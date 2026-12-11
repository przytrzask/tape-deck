import {
  framingScale,
  frameIndexAt,
  frameTimeUs,
  overlayTimeUs,
  segmentsAt,
  transitionAt,
} from "@tape-deck/domain";
import type {
  ActiveSegment,
  EffectInstanceValue,
  FilmPlan,
  FramingValue,
  Segment,
  TitleLayerValue,
} from "@tape-deck/domain";
import { Option } from "effect";

import { COMMON, COPY, EFFECTS_BY_ID, SOURCE, VERT } from "./effects/index.js";
import type {
  EffectDef,
  EnvelopeTime,
  Pass,
  Uniforms,
} from "./effects/index.js";
import { EngineFailed } from "./errors.js";
import type { FrameSource } from "./frames.js";
import { ghostDepth, ghostWindowStart } from "./history.js";
import { drawStamp } from "./stamp.js";
import { TitleArtist } from "./titles/draw.js";
import { TITLE_PASS } from "./titles/title-pass.js";
import { transitionPass } from "./transitions/index.js";

export interface Engine {
  readonly dispose: () => void;
  readonly renderAt: (tUs: number, frames: FrameSource) => void;
  readonly resize: (width: number, height: number) => void;
  readonly setPlan: (plan: FilmPlan) => void;
}

export type EngineCanvas = HTMLCanvasElement | OffscreenCanvas;

interface Target {
  readonly framebuffer: WebGLFramebuffer;
  readonly texture: WebGLTexture;
}

interface Program {
  readonly locations: Map<string, WebGLUniformLocation | null>;
  readonly program: WebGLProgram;
}

interface Moment {
  readonly filmUs: number;
  readonly segment: Segment;
  readonly sourceUs: number;
  readonly tUs: number;
}

interface GhostState {
  readonly acc: readonly [Target, Target];
  anchor: number;
  frame: number;
  latest: number;
  offset: number;
  signature: string;
}

const sourceScale = (
  sourceAspect: number,
  filmAspect: number,
  framing: FramingValue
) => {
  const scale = framingScale(sourceAspect, filmAspect, framing);

  return { u_scaleX: scale.x, u_scaleY: scale.y } satisfies Uniforms;
};

const BLANK_ASPECT = 16 / 9;

const sizeOf = (source: TexImageSource): readonly [number, number] => {
  if ("displayWidth" in source) {
    return [source.displayWidth, source.displayHeight];
  }

  if ("videoWidth" in source) {
    return [source.videoWidth, source.videoHeight];
  }

  if ("naturalWidth" in source) {
    return [source.naturalWidth, source.naturalHeight];
  }

  return [source.width, source.height];
};

const aspectOf = (source: TexImageSource | undefined) => {
  if (source === undefined) {
    return BLANK_ASPECT;
  }

  const [width, height] = sizeOf(source);

  return width > 0 && height > 0 ? width / height : BLANK_ASPECT;
};

const paramUniforms = (effect: EffectDef, instance: EffectInstanceValue) => {
  const uniforms: Record<string, number> = {};

  for (const param of effect.params) {
    uniforms[`p_${param.key}`] = instance.params[param.key] ?? param.value;
  }

  return uniforms;
};

const envelopeTime = (fps: number, moment: Moment): EnvelopeTime => {
  const frame = frameIndexAt(fps, moment.tUs);

  return {
    clipFrame: Math.max(0, frame - frameIndexAt(fps, moment.segment.startUs)),
    fps,
    frame,
  };
};

const paramOf = (
  instance: EffectInstanceValue,
  key: string,
  fallback: number
) => instance.params[key] ?? fallback;

const contextOf = (canvas: EngineCanvas) => {
  const context = canvas.getContext("webgl2", {
    antialias: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: true,
  });

  if (!(context instanceof WebGL2RenderingContext)) {
    throw new EngineFailed({
      log: 'getContext("webgl2") returned no WebGL2 context',
      pass: "context",
      reason: "no-webgl2",
      message:
        "The Tape Deck engine could not start. This browser gave no WebGL2 context. Fix: use a Chromium-based browser with hardware acceleration on.",
    });
  }

  return context;
};

class GlEngine implements Engine {
  readonly #auxTextures = new Map<number, WebGLTexture>();
  readonly #blank: WebGLTexture;
  readonly #buffer: WebGLBuffer;
  readonly #canvas: EngineCanvas;
  readonly #ghosts = new Map<number, GhostState>();
  readonly #gl: WebGL2RenderingContext;
  readonly #historyTexture: WebGLTexture;
  readonly #programs = new Map<string, Program>();
  readonly #sourceTexture: WebGLTexture;
  readonly #stamps = new Map<number, OffscreenCanvas>();
  readonly #titleArtist = new TitleArtist();
  readonly #titleTexture: WebGLTexture;
  readonly #vao: WebGLVertexArrayObject;
  #partner: readonly [Target, Target] | undefined;
  #ping: readonly [Target, Target] | undefined;
  #plan: FilmPlan | undefined;
  #planVersion = 0;
  #scratch: readonly [Target, Target] | undefined;
  #titleDrawn = "";

  constructor(canvas: EngineCanvas) {
    this.#canvas = canvas;
    this.#gl = contextOf(canvas);
    const gl = this.#gl;
    this.#vao = gl.createVertexArray();
    gl.bindVertexArray(this.#vao);
    this.#buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.#blank = this.#texture(2, 2);
    this.#sourceTexture = this.#texture(2, 2);
    this.#historyTexture = this.#texture(2, 2);
    this.#titleTexture = this.#texture(2, 2);
  }

  setPlan(plan: FilmPlan) {
    this.#plan = plan;
    this.#planVersion += 1;

    const live = new Set(
      plan.segments.flatMap((segment) =>
        segment.look.effects.map((effect) => effect.uid)
      )
    );

    for (const uid of this.#ghosts.keys()) {
      if (!live.has(uid)) {
        this.#dropGhost(uid);
      }
    }

    for (const uid of this.#auxTextures.keys()) {
      if (!live.has(uid)) {
        this.#gl.deleteTexture(this.#auxTextures.get(uid) ?? null);
        this.#auxTextures.delete(uid);
        this.#stamps.delete(uid);
      }
    }
  }

  resize(width: number, height: number) {
    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));

    if (
      this.#canvas.width === w &&
      this.#canvas.height === h &&
      this.#ping !== undefined
    ) {
      return;
    }

    this.#canvas.width = w;
    this.#canvas.height = h;
    this.#dropTargets();
    this.#ping = [this.#target(w, h), this.#target(w, h)];
    this.#partner = [this.#target(w, h), this.#target(w, h)];
    this.#scratch = [this.#target(w, h), this.#target(w, h)];
  }

  renderAt(tUs: number, frames: FrameSource) {
    const gl = this.#gl;
    const plan = this.#plan;

    if (this.#ping === undefined) {
      this.resize(this.#canvas.width, this.#canvas.height);
    }

    const ping = this.#ping;
    const [active, other] = plan === undefined ? [] : segmentsAt(plan, tUs);

    if (active === undefined || ping === undefined || plan === undefined) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.#canvas.width, this.#canvas.height);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);

      return;
    }

    const moment: Moment = {
      filmUs: tUs,
      segment: active.segment,
      sourceUs: active.sourceUs,
      tUs,
    };

    const output = this.#renderSegment(active, frames, ping, true, tUs);
    const transition = transitionAt(plan, tUs);

    const pass =
      transition === undefined ? undefined : transitionPass(transition.kind);

    const over = this.#titles("OVER", tUs);

    if (pass === undefined || transition === undefined) {
      this.#pass(
        this.#program(over === undefined ? COPY : TITLE_PASS),
        output,
        undefined,
        {},
        moment,
        over === undefined ? {} : { aux: over }
      );

      return;
    }

    let from = output;
    let to = output;

    if (pass.both && other !== undefined && this.#partner !== undefined) {
      const held = this.#renderSegment(
        other,
        frames,
        this.#partner,
        false,
        tUs
      );

      if (other.segment === transition.from) {
        from = held;
      } else {
        to = held;
      }
    }

    const mixed = over === undefined ? undefined : this.#scratch?.[0];

    this.#pass(
      this.#program(pass),
      from,
      mixed,
      {
        u_cut:
          transition.beforeUs /
          Math.max(1, transition.beforeUs + transition.afterUs),
        u_progress: transition.progress,
      },
      moment,
      { aux: to }
    );

    if (mixed !== undefined && over !== undefined) {
      this.#pass(
        this.#program(TITLE_PASS),
        mixed.texture,
        undefined,
        {},
        moment,
        { aux: this.#titles("OVER", tUs) ?? over }
      );
    }
  }

  #titles(layer: TitleLayerValue, filmUs: number) {
    const plan = this.#plan;

    const key = JSON.stringify([
      this.#planVersion,
      layer,
      filmUs,
      this.#canvas.width,
      this.#canvas.height,
    ]);

    if (key === this.#titleDrawn) {
      return this.#titleTexture;
    }

    const drawn =
      plan !== undefined &&
      plan.titles.length > 0 &&
      filmUs < plan.durationUs &&
      this.#titleArtist.draw(plan.titles, layer, filmUs, {
        height: this.#canvas.height,
        width: this.#canvas.width,
      });

    this.#titleDrawn = drawn ? key : "";

    return drawn
      ? this.#upload(this.#titleTexture, this.#titleArtist.canvas)
      : undefined;
  }

  #renderSegment(
    active: ActiveSegment,
    frames: FrameSource,
    targets: readonly [Target, Target],
    foldGhosts: boolean,
    filmUs: number
  ) {
    const moment: Moment = {
      filmUs,
      segment: active.segment,
      sourceUs: active.sourceUs,
      tUs: active.atUs,
    };

    const source = frames.source(active.segment, active.sourceUs);
    const input = this.#upload(this.#sourceTexture, source);

    return this.#runChain(
      active.segment.look.effects,
      { aspect: aspectOf(source), texture: input },
      moment,
      frames,
      targets,
      foldGhosts
    );
  }

  dispose() {
    const gl = this.#gl;

    for (const uid of this.#ghosts.keys()) {
      this.#dropGhost(uid);
    }

    for (const texture of this.#auxTextures.values()) {
      gl.deleteTexture(texture);
    }

    this.#auxTextures.clear();
    this.#stamps.clear();
    this.#dropTargets();

    for (const { program } of this.#programs.values()) {
      gl.deleteProgram(program);
    }

    this.#programs.clear();
    gl.deleteTexture(this.#blank);
    gl.deleteTexture(this.#sourceTexture);
    gl.deleteTexture(this.#historyTexture);
    gl.deleteTexture(this.#titleTexture);
    gl.deleteBuffer(this.#buffer);
    gl.deleteVertexArray(this.#vao);
  }

  #runChain(
    effects: readonly EffectInstanceValue[],
    input: { readonly aspect: number; readonly texture: WebGLTexture },
    moment: Moment,
    frames: FrameSource,
    targets: readonly [Target, Target],
    foldGhosts: boolean
  ) {
    let at = 0;
    const plan = this.#plan;
    this.#pass(
      this.#program(SOURCE),
      input.texture,
      targets[0],
      sourceScale(
        input.aspect,
        this.#canvas.width / Math.max(1, this.#canvas.height),
        plan?.framing ?? "fill"
      ),
      moment
    );
    let current = targets[0].texture;
    const under = this.#titles("UNDER", moment.filmUs);

    if (under !== undefined) {
      this.#pass(this.#program(TITLE_PASS), current, targets[1], {}, moment, {
        aux: under,
      });
      current = targets[1].texture;
      at = 1;
    }

    const advance = () => {
      at = at === 0 ? 1 : 0;

      return at === 0 ? targets[0] : targets[1];
    };

    for (const [index, instance] of effects.entries()) {
      if (!instance.enabled) {
        continue;
      }

      const effect = EFFECTS_BY_ID[instance.effectId];
      const params = paramUniforms(effect, instance);

      const uniforms =
        effect.envelope === undefined
          ? params
          : {
              ...params,
              ...effect.envelope(envelopeTime(plan?.fps ?? 30, moment), params),
            };

      const out = advance();

      if (effect.kind === "feedback" && foldGhosts) {
        const trail = this.#ghost(
          effect,
          instance,
          effects.slice(0, index).filter((before) => before.enabled),
          current,
          moment,
          frames
        );

        this.#pass(this.#program(COPY), trail, out, {}, moment);
      } else {
        this.#pass(this.#program(effect), current, out, uniforms, moment, {
          aux: this.#aux(effect, instance, moment, frames),
        });
      }

      current = out.texture;
    }

    return current;
  }

  #ghost(
    effect: EffectDef,
    instance: EffectInstanceValue,
    prefix: readonly EffectInstanceValue[],
    current: WebGLTexture,
    moment: Moment,
    frames: FrameSource
  ) {
    const fps = this.#plan?.fps ?? 30;
    const frame = frameIndexAt(fps, moment.tUs);
    const offset = moment.tUs - frameTimeUs(fps, frame);

    const anchor = ghostWindowStart(
      frame,
      ghostDepth(paramOf(instance, "decay", 0.6))
    );

    const signature = JSON.stringify([
      this.#planVersion,
      moment.segment.index,
      this.#canvas.width,
      this.#canvas.height,
      prefix,
      instance,
    ]);

    const state = this.#ghostState(instance.uid);
    const uniforms = paramUniforms(effect, instance);
    const program = this.#program(effect);

    const step = (input: WebGLTexture, at: Moment) => {
      const out = state.latest === 0 ? 1 : 0;
      const previous = state.acc[state.latest]?.texture ?? this.#blank;
      this.#pass(
        program,
        input,
        out === 0 ? state.acc[0] : state.acc[1],
        uniforms,
        at,
        { previous }
      );
      state.latest = out;
    };

    const reusable =
      state.latest >= 0 &&
      state.signature === signature &&
      state.anchor === anchor &&
      state.offset === offset;

    if (reusable && state.frame === frame) {
      return state.acc[state.latest]?.texture ?? this.#blank;
    }

    if (reusable && state.frame === frame - 1) {
      step(current, moment);
      state.frame = frame;

      return state.acc[state.latest]?.texture ?? this.#blank;
    }

    state.latest = -1;

    for (let back = anchor; back < frame; back += 1) {
      const tUs = frameTimeUs(fps, back) + offset;

      if (tUs >= moment.segment.startUs) {
        const at: Moment = {
          filmUs: tUs,
          segment: moment.segment,
          sourceUs: moment.sourceUs - (moment.tUs - tUs),
          tUs,
        };

        step(this.#historyInput(prefix, at, frames), at);
      }
    }

    step(current, moment);
    state.signature = signature;
    state.anchor = anchor;
    state.offset = offset;
    state.frame = frame;

    return state.acc[state.latest]?.texture ?? this.#blank;
  }

  #historyInput(
    prefix: readonly EffectInstanceValue[],
    at: Moment,
    frames: FrameSource
  ) {
    const scratch = this.#scratch;
    const source = frames.history(at.segment, at.sourceUs);
    const texture = this.#upload(this.#historyTexture, source);

    if (scratch === undefined) {
      return texture;
    }

    return this.#runChain(
      prefix,
      { aspect: aspectOf(source), texture },
      at,
      frames,
      scratch,
      false
    );
  }

  #aux(
    effect: EffectDef,
    instance: EffectInstanceValue,
    moment: Moment,
    frames: FrameSource
  ) {
    if (effect.kind === "video") {
      const asset = Option.getOrUndefined(instance.overlay);

      const image =
        asset === undefined
          ? undefined
          : frames.overlay(
              asset,
              overlayTimeUs(
                moment.segment,
                moment.tUs,
                paramOf(instance, "speed", 1)
              )
            );

      return image === undefined
        ? this.#blank
        : this.#upload(this.#auxTexture(instance.uid), image);
    }

    if (effect.kind === "text") {
      const canvas = this.#stampCanvas(instance.uid);
      const context = canvas.getContext("2d");

      if (context === null) {
        return this.#blank;
      }

      drawStamp(
        context,
        moment.segment.wallStartUs + moment.sourceUs,
        instance.params
      );

      return this.#upload(this.#auxTexture(instance.uid), canvas);
    }

    return this.#blank;
  }

  #stampCanvas(uid: number) {
    const { width } = this.#canvas;
    const { height } = this.#canvas;
    const existing = this.#stamps.get(uid);

    if (
      existing !== undefined &&
      existing.width === width &&
      existing.height === height
    ) {
      return existing;
    }

    const canvas = new OffscreenCanvas(width, height);
    this.#stamps.set(uid, canvas);

    return canvas;
  }

  #auxTexture(uid: number) {
    const existing = this.#auxTextures.get(uid);

    if (existing !== undefined) {
      return existing;
    }

    const texture = this.#texture(2, 2);
    this.#auxTextures.set(uid, texture);

    return texture;
  }

  #ghostState(uid: number) {
    const existing = this.#ghosts.get(uid);

    if (existing !== undefined) {
      return existing;
    }

    const state: GhostState = {
      acc: [
        this.#target(this.#canvas.width, this.#canvas.height),
        this.#target(this.#canvas.width, this.#canvas.height),
      ],
      anchor: 0,
      frame: -1,
      latest: -1,
      offset: 0,
      signature: "",
    };

    this.#ghosts.set(uid, state);

    return state;
  }

  #dropGhost(uid: number) {
    const state = this.#ghosts.get(uid);

    if (state !== undefined) {
      for (const target of state.acc) {
        this.#dropTarget(target);
      }
    }

    this.#ghosts.delete(uid);
  }

  #dropTargets() {
    for (const target of [
      ...(this.#ping ?? []),
      ...(this.#partner ?? []),
      ...(this.#scratch ?? []),
    ]) {
      this.#dropTarget(target);
    }

    this.#ping = undefined;
    this.#partner = undefined;
    this.#scratch = undefined;

    for (const uid of this.#ghosts.keys()) {
      this.#dropGhost(uid);
    }
  }

  #dropTarget(target: Target) {
    this.#gl.deleteFramebuffer(target.framebuffer);
    this.#gl.deleteTexture(target.texture);
  }

  #texture(width: number, height: number) {
    const gl = this.#gl;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      width,
      height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    return texture;
  }

  #target(width: number, height: number): Target {
    const gl = this.#gl;
    const texture = this.#texture(width, height);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      texture,
      0
    );

    return { framebuffer, texture };
  }

  #upload(texture: WebGLTexture, source: TexImageSource | undefined) {
    if (source === undefined) {
      return this.#blank;
    }

    const gl = this.#gl;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      source
    );

    return texture;
  }

  #program(pass: Pass) {
    const cached = this.#programs.get(pass.id);

    if (cached !== undefined) {
      return cached;
    }

    const gl = this.#gl;

    const compile = (type: number, text: string) => {
      const shader = gl.createShader(type);

      if (shader === null) {
        throw new EngineFailed({
          reason: "shader",
          log: "createShader returned null",
          message: `The ${pass.id} pass could not start. The WebGL2 context is lost. Fix: reload the page.`,
          pass: pass.id,
        });
      }

      gl.shaderSource(shader, text);
      gl.compileShader(shader);

      if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true) {
        const log = gl.getShaderInfoLog(shader) ?? "";
        throw new EngineFailed({
          reason: "shader",
          log,
          message: `The ${pass.id} shader did not compile. ${log} Fix: correct the GLSL in packages/engine/src/effects.`,
          pass: pass.id,
        });
      }

      return shader;
    };

    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, COMMON + pass.frag));
    gl.bindAttribLocation(program, 0, "a");
    gl.linkProgram(program);

    if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) {
      const log = gl.getProgramInfoLog(program) ?? "";
      throw new EngineFailed({
        reason: "shader",
        log,
        message: `The ${pass.id} program did not link. ${log} Fix: correct the GLSL in packages/engine/src/effects.`,
        pass: pass.id,
      });
    }

    const entry: Program = { locations: new Map(), program };
    this.#programs.set(pass.id, entry);

    return entry;
  }

  #location(program: Program, name: string) {
    if (!program.locations.has(name)) {
      program.locations.set(
        name,
        this.#gl.getUniformLocation(program.program, name)
      );
    }

    return program.locations.get(name) ?? null;
  }

  #pass(
    program: Program,
    input: WebGLTexture,
    out: Target | undefined,
    uniforms: Uniforms,
    moment: Moment,
    textures: {
      readonly aux?: WebGLTexture;
      readonly previous?: WebGLTexture;
    } = {}
  ) {
    const gl = this.#gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, out?.framebuffer ?? null);
    gl.viewport(0, 0, this.#canvas.width, this.#canvas.height);
    gl.useProgram(program.program);

    const bound = [
      [input, "u_tex"],
      [textures.previous ?? this.#blank, "u_prev"],
      [textures.aux ?? this.#blank, "u_aux"],
    ] as const;

    for (const [unit, [texture, name]] of bound.entries()) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(this.#location(program, name), unit);
    }

    gl.uniform2f(
      this.#location(program, "u_res"),
      this.#canvas.width,
      this.#canvas.height
    );
    gl.uniform1f(this.#location(program, "u_time"), moment.tUs / 1_000_000);
    gl.uniform1f(
      this.#location(program, "u_frame"),
      frameIndexAt(this.#plan?.fps ?? 30, moment.tUs)
    );

    for (const [name, value] of Object.entries(uniforms)) {
      gl.uniform1f(this.#location(program, name), value);
    }

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

export const createEngine = (canvas: EngineCanvas): Engine =>
  new GlEngine(canvas);
