import { ProjectSnapshot, frameTimeUs, planProject } from "@tape-deck/domain";
import { createEngine, loadTitleFonts } from "@tape-deck/engine";
import { Effect, FiberSet, Schema } from "effect";
import {
  CanvasSource,
  Mp4OutputFormat,
  Output,
  Quality,
  StreamTarget,
} from "mediabunny";
import type { StreamTargetChunk } from "mediabunny";

import { RenderHost } from "../../client/render-host.js";
import { ExportFrames } from "./export-frames.js";
import { FramesFailed } from "./frames-failed.js";

const JPEG_QUALITY = 0.9;

const MAX_ROUNDS = 4;

const StillRequest = Schema.fromJsonString(
  Schema.Struct({
    height: Schema.Int,
    snapshot: Schema.toCodecJson(ProjectSnapshot),
    tUs: Schema.Finite,
    width: Schema.Int,
  })
);

const titleFonts = Effect.tryPromise({
  catch: (cause) =>
    new FramesFailed({
      message: `Could not load the title fonts: ${cause instanceof Error ? cause.message : String(cause)}. Fix: rebuild the web app (pnpm build) so apps/web/dist has its font files.`,
      url: "fonts",
    }),
  try: () => loadTitleFonts(document.fonts),
});

const encodeFailed = (cause: unknown) =>
  new FramesFailed({
    message: `Could not encode the still: ${String(cause)}`,
    url: "canvas",
  });

const toBase64 = (blob: Blob) =>
  Effect.tryPromise({
    catch: encodeFailed,
    try: () => blob.arrayBuffer(),
  }).pipe(
    Effect.map((buffer) => {
      let binary = "";

      for (const byte of new Uint8Array(buffer)) {
        binary += String.fromCodePoint(byte);
      }

      return btoa(binary);
    })
  );

const renderOnce = (
  canvas: OffscreenCanvas,
  frames: ExportFrames,
  plan: ReturnType<typeof planProject>,
  tUs: number
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => createEngine(canvas)),
    (engine) =>
      Effect.sync(() => {
        engine.resize(canvas.width, canvas.height);
        engine.setPlan(plan);
        engine.renderAt(tUs, frames);

        return frames.missed;
      }),
    (engine) =>
      Effect.sync(() => {
        engine.dispose();
      })
  );

const still = (json: string) =>
  Effect.gen(function* renderStill() {
    const request = yield* Schema.decodeEffect(StillRequest)(json);
    yield* titleFonts;
    const { snapshot } = request;
    const plan = planProject(snapshot.project, snapshot.media);
    const canvas = new OffscreenCanvas(request.width, request.height);

    const frames = yield* Effect.acquireRelease(
      Effect.sync(
        () =>
          new ExportFrames(plan, {
            overlays: snapshot.overlays.flatMap((overlay) =>
              overlay.previewUrl === undefined
                ? []
                : [{ key: overlay.assetId, url: overlay.previewUrl }]
            ),
            sources: snapshot.media.flatMap((media) =>
              media.previewUrl === undefined
                ? []
                : [{ key: media.clipId, url: media.previewUrl }]
            ),
          })
      ),
      (made) =>
        Effect.sync(() => {
          made.release();
        })
    );

    yield* frames.prepare(request.tUs);

    let missed = yield* renderOnce(canvas, frames, plan, request.tUs);

    for (let round = 1; missed.length > 0 && round < MAX_ROUNDS; round += 1) {
      yield* frames.load(missed);
      missed = yield* renderOnce(canvas, frames, plan, request.tUs);
    }

    if (missed.length > 0) {
      return yield* new FramesFailed({
        message: `Frames still missing after ${MAX_ROUNDS} rounds: ${missed.map((frame) => `${frame.url} @ ${frame.us} µs`).join(", ")}`,
        url: missed[0]?.url ?? "",
      });
    }

    const blob = yield* Effect.tryPromise({
      catch: encodeFailed,
      try: () =>
        canvas.convertToBlob({ quality: JPEG_QUALITY, type: "image/jpeg" }),
    });

    return { jpeg: yield* toBase64(blob) };
  }).pipe(Effect.scoped);

const REPORT_EVERY = 15;

const CHUNK_SIZE = 8 * 1024 * 1024;

const BITS_PER_PIXEL = 0.33;

const FilmRequest = Schema.fromJsonString(
  Schema.Struct({
    fps: Schema.Int,
    frames: Schema.Int,
    height: Schema.Int,
    snapshot: Schema.toCodecJson(ProjectSnapshot),
    sources: Schema.Array(
      Schema.Struct({
        clipId: Schema.String,
        fps: Schema.Finite,
        startUs: Schema.Finite,
        url: Schema.String,
      })
    ),
    width: Schema.Int,
  })
);

const filmFailed = (step: string) => (cause: unknown) =>
  new FramesFailed({
    message: `Could not ${step}: ${cause instanceof Error ? cause.message : String(cause)}`,
    url: "film",
  });

const film = (json: string) =>
  Effect.gen(function* renderFilm() {
    const request = yield* Schema.decodeEffect(FilmRequest)(json);
    yield* titleFonts;
    const host = yield* RenderHost;
    const run = yield* FiberSet.makeRuntimePromise();
    const { snapshot } = request;
    const plan = planProject(snapshot.project, snapshot.media);
    const canvas = new OffscreenCanvas(request.width, request.height);

    const engine = yield* Effect.acquireRelease(
      Effect.sync(() => createEngine(canvas)),
      (made) =>
        Effect.sync(() => {
          made.dispose();
        })
    );

    engine.resize(request.width, request.height);
    engine.setPlan(plan);

    const frames = yield* Effect.acquireRelease(
      Effect.sync(
        () =>
          new ExportFrames(plan, {
            overlays: snapshot.overlays.flatMap((overlay) =>
              overlay.previewUrl === undefined
                ? []
                : [{ key: overlay.assetId, url: overlay.previewUrl }]
            ),
            sources: request.sources.map((source) => ({
              fps: source.fps,
              key: source.clipId,
              startUs: source.startUs,
              url: source.url,
            })),
          })
      ),
      (made) =>
        Effect.sync(() => {
          made.release();
        })
    );

    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: false }),
      target: new StreamTarget(
        new WritableStream<StreamTargetChunk>({
          write: (chunk) => run(host.chunk(chunk.position, chunk.data)),
        }),
        {
          chunkSize: CHUNK_SIZE,
          chunked: true,
        }
      ),
    });

    const video = new CanvasSource(canvas, {
      codec: "avc",
      keyFrameInterval: 2,
      latencyMode: "quality",
      quality: new Quality({
        bitrate: Math.round(
          request.width * request.height * request.fps * BITS_PER_PIXEL
        ),
      }),
    });

    output.addVideoTrack(video, { frameRate: request.fps });

    yield* Effect.tryPromise({
      catch: filmFailed("start the H.264 encoder"),
      try: () => output.start(),
    });

    for (let frame = 0; frame < request.frames; frame += 1) {
      const tUs = frameTimeUs(request.fps, frame);

      yield* frames.prepare(tUs);
      engine.renderAt(tUs, frames);

      const { missed } = frames;

      if (missed.length > 0) {
        return yield* new FramesFailed({
          message: `Frame ${frame} needs frames that could not be decoded: ${missed.map((wanted) => `${wanted.url} @ ${wanted.us} µs`).join(", ")}`,
          url: missed[0]?.url ?? "",
        });
      }

      yield* Effect.tryPromise({
        catch: filmFailed(`encode frame ${frame}`),
        try: () => video.add(frame / request.fps, 1 / request.fps),
      });

      if ((frame + 1) % REPORT_EVERY === 0 || frame + 1 === request.frames) {
        yield* host.frames(frame + 1);
      }
    }

    yield* Effect.tryPromise({
      catch: filmFailed("finish the MP4"),
      try: () => output.finalize(),
    });

    return { frames: request.frames };
  }).pipe(Effect.scoped, Effect.provide(RenderHost.layer));

const gpu = () => {
  const gl = new OffscreenCanvas(2, 2).getContext("webgl2");

  if (gl === null) {
    return "none";
  }

  const info = gl.getExtension("WEBGL_debug_renderer_info");

  return String(
    gl.getParameter(info === null ? gl.RENDERER : info.UNMASKED_RENDERER_WEBGL)
  );
};

Object.assign(globalThis, {
  tapeDeckRender: {
    film: (json: string) => Effect.runPromise(film(json)),
    gpu,
    still: (json: string) => Effect.runPromise(still(json)),
  },
});
