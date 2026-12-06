import {
  frameIndexAt,
  frameTimeUs,
  overlayTimeUs,
  segmentsAt,
  transitionAt,
} from "@tape-deck/domain";
import type { ActiveSegment, FilmPlan, Segment } from "@tape-deck/domain";
import {
  EFFECTS_BY_ID,
  ghostDepth,
  ghostWindowStart,
  transitionPass,
} from "@tape-deck/engine";
import type { FrameSource } from "@tape-deck/engine";
import { Effect, Option } from "effect";
import { ALL_FORMATS, Input, UrlSource, VideoSampleSink } from "mediabunny";
import type { Source, VideoSample } from "mediabunny";

import { FramesFailed } from "./frames-failed.js";

export const DECODE_FPS = 30;

const SEEK_AHEAD_FRAMES = 60;

export interface MediaUrl {
  readonly fps?: number;
  readonly key: string;
  readonly startUs?: number;
  readonly url: string;
}

export interface FrameRequest {
  readonly kind: "overlay" | "source";
  readonly url: string;
  readonly us: number;
}

interface Track {
  cursor: AsyncGenerator<VideoSample, void, unknown> | undefined;
  readonly durationUs: number;
  readonly fps: number;
  readonly frames: Map<number, VideoFrame>;
  readonly input: Input;
  last: { readonly frame: VideoFrame; readonly index: number } | undefined;
  nextIndex: number;
  readonly sink: VideoSampleSink;
  readonly startUs: number;
}

interface Layout {
  readonly fps: number;
  readonly startUs: number;
}

export interface ExportFramesOptions {
  readonly open?: (url: string) => Source;
  readonly overlays: readonly MediaUrl[];
  readonly sources: readonly MediaUrl[];
}

export const sampleSeconds = (us: number, fps = DECODE_FPS) =>
  (frameIndexAt(fps, us) + 0.5) / fps;

const wrap = (us: number, durationUs: number) =>
  durationUs > 0 ? ((us % durationUs) + durationUs) % durationUs : us;

const paramOf = (
  params: Readonly<Record<string, number>>,
  key: string,
  fallback: number
) => params[key] ?? fallback;

const indexIn = (request: FrameRequest, track: Track) => {
  const local =
    request.kind === "overlay"
      ? wrap(request.us, track.durationUs)
      : request.us - track.startUs;

  return frameIndexAt(track.fps, Math.max(0, local));
};

const coveredFrames = (sample: VideoSample, fps: number) => {
  const length = sample.duration > 0 ? sample.duration : 1 / fps;
  const first = Math.max(0, Math.ceil(sample.timestamp * fps - 0.5 - 1e-6));
  const end = Math.ceil((sample.timestamp + length) * fps - 0.5 - 1e-6);

  return { end: Math.max(end, first + 1), first };
};

const keepSample = (
  track: Track,
  sample: VideoSample,
  want: ReadonlySet<number>
) => {
  const covered = coveredFrames(sample, track.fps);

  if (covered.end > track.nextIndex) {
    const frame = sample.toVideoFrame();

    for (let index = covered.first; index < covered.end; index += 1) {
      if (want.has(index) && !track.frames.has(index)) {
        track.frames.set(index, frame.clone());
      }
    }

    track.last?.frame.close();
    track.last = { frame, index: covered.end - 1 };
    track.nextIndex = covered.end;
  }

  sample.close();
};

const holdLast = (track: Track, wanted: readonly number[]) => {
  const { last } = track;

  if (last !== undefined) {
    for (const index of wanted) {
      if (index > last.index && !track.frames.has(index)) {
        track.frames.set(index, last.frame.clone());
      }
    }
  }
};

const cursorFor = (track: Track, first: number) => {
  if (
    track.cursor === undefined ||
    first < track.nextIndex ||
    first - track.nextIndex > SEEK_AHEAD_FRAMES
  ) {
    void track.cursor?.return();
    track.cursor = track.sink.samples((first + 0.5) / track.fps);
    track.nextIndex = first;
  }

  return track.cursor;
};

const pull = (track: Track, wanted: readonly number[], url: string) =>
  Effect.gen(function* pullFrames() {
    const first = wanted[0] ?? 0;
    const lastWanted = wanted.at(-1) ?? first;
    const want = new Set(wanted);
    const cursor = cursorFor(track, first);
    let ended = false;

    while (!ended && track.nextIndex <= lastWanted) {
      const step = yield* Effect.tryPromise({
        catch: (cause) =>
          new FramesFailed({
            message: `Could not decode ${url}: ${String(cause)}`,
            url,
          }),
        try: () => cursor.next(),
      });

      if (step.done === true) {
        ended = true;
      } else {
        keepSample(track, step.value, want);
      }
    }

    holdLast(track, wanted);
  });

export class ExportFrames implements FrameSource {
  readonly #layouts = new Map<string, Layout>();
  readonly #missed = new Map<string, FrameRequest>();
  readonly #open: (url: string) => Source;
  readonly #overlayUrls: ReadonlyMap<string, string>;
  readonly #plan: FilmPlan;
  readonly #sourceUrls: ReadonlyMap<string, string>;
  readonly #tracks = new Map<string, Track>();

  constructor(plan: FilmPlan, options: ExportFramesOptions) {
    this.#plan = plan;
    this.#open = options.open ?? ((url) => new UrlSource(url));
    this.#sourceUrls = new Map(
      options.sources.map((entry) => [entry.key, entry.url])
    );
    this.#overlayUrls = new Map(
      options.overlays.map((entry) => [entry.key, entry.url])
    );

    for (const entry of [...options.sources, ...options.overlays]) {
      this.#layouts.set(entry.url, {
        fps: entry.fps ?? DECODE_FPS,
        startUs: entry.startUs ?? 0,
      });
    }
  }

  get missed(): readonly FrameRequest[] {
    return [...this.#missed.values()];
  }

  needs(tUs: number): readonly FrameRequest[] {
    const [active, other] = segmentsAt(this.#plan, tUs);

    if (active === undefined) {
      return [];
    }

    const transition = transitionAt(this.#plan, tUs);

    const mixesBoth =
      transition !== undefined &&
      transitionPass(transition.kind)?.both === true;

    return [
      ...this.#segmentNeeds(active, true),
      ...(mixesBoth && other !== undefined
        ? this.#segmentNeeds(other, false)
        : []),
    ];
  }

  #segmentNeeds(active: ActiveSegment, withHistory: boolean) {
    const { segment } = active;
    const tUs = active.atUs;
    const effects = segment.look.effects.filter((effect) => effect.enabled);
    const sourceUrl = this.#sourceUrls.get(segment.source);
    const wanted: FrameRequest[] = [];

    const overlaysAt = (at: number, chain: typeof effects) => {
      for (const effect of chain) {
        const asset = Option.getOrUndefined(effect.overlay);

        const url =
          asset === undefined ? undefined : this.#overlayUrls.get(asset);

        if (
          EFFECTS_BY_ID[effect.effectId].kind === "video" &&
          url !== undefined
        ) {
          wanted.push({
            kind: "overlay",
            url,
            us: overlayTimeUs(segment, at, paramOf(effect.params, "speed", 1)),
          });
        }
      }
    };

    if (sourceUrl !== undefined) {
      wanted.push({ kind: "source", url: sourceUrl, us: active.sourceUs });
    }

    overlaysAt(tUs, effects);

    if (!withHistory) {
      return wanted;
    }

    const { fps } = this.#plan;
    const frame = frameIndexAt(fps, tUs);
    const offset = tUs - frameTimeUs(fps, frame);

    for (const [index, effect] of effects.entries()) {
      if (EFFECTS_BY_ID[effect.effectId].kind === "feedback") {
        const depth = ghostDepth(paramOf(effect.params, "decay", 0.6));
        const prefix = effects.slice(0, index);

        for (
          let back = ghostWindowStart(frame, depth);
          back < frame;
          back += 1
        ) {
          const at = frameTimeUs(fps, back) + offset;

          if (at >= segment.startUs) {
            if (sourceUrl !== undefined) {
              wanted.push({
                kind: "source",
                url: sourceUrl,
                us: active.sourceUs - (tUs - at),
              });
            }

            overlaysAt(at, prefix);
          }
        }
      }
    }

    return wanted;
  }

  prepare(tUs: number) {
    return Effect.gen({ self: this }, function* prepareFrames() {
      this.#missed.clear();

      const requests = this.needs(tUs);
      const byUrl = yield* this.#indexes(requests);

      for (const [url, track] of this.#tracks) {
        const keep = byUrl.get(url) ?? new Set<number>();

        for (const [index, frame] of track.frames) {
          if (!keep.has(index)) {
            frame.close();
            track.frames.delete(index);
          }
        }
      }

      yield* this.#decode(byUrl);
    });
  }

  load(requests: readonly FrameRequest[]) {
    return Effect.gen({ self: this }, function* loadFrames() {
      yield* this.#decode(yield* this.#indexes(requests));
      this.#missed.clear();
    });
  }

  release() {
    for (const track of this.#tracks.values()) {
      for (const frame of track.frames.values()) {
        frame.close();
      }

      track.frames.clear();
      track.last?.frame.close();
      void track.cursor?.return();
      track.input.dispose();
    }

    this.#tracks.clear();
  }

  history(segment: Segment, sourceUs: number) {
    return this.source(segment, sourceUs);
  }

  overlay(asset: string, overlayUs: number) {
    const url = this.#overlayUrls.get(asset);

    return url === undefined
      ? undefined
      : this.#lookup({ kind: "overlay", url, us: overlayUs });
  }

  source(segment: Segment, sourceUs: number) {
    const url = this.#sourceUrls.get(segment.source);

    return url === undefined
      ? undefined
      : this.#lookup({ kind: "source", url, us: sourceUs });
  }

  #indexes(requests: readonly FrameRequest[]) {
    return Effect.gen({ self: this }, function* indexesOf() {
      const byUrl = new Map<string, Set<number>>();

      for (const request of requests) {
        const track = yield* this.#track(request.url);
        const indexes = byUrl.get(request.url) ?? new Set<number>();

        indexes.add(indexIn(request, track));
        byUrl.set(request.url, indexes);
      }

      return byUrl;
    });
  }

  #lookup(request: FrameRequest) {
    const track = this.#tracks.get(request.url);

    const frame =
      track === undefined
        ? undefined
        : track.frames.get(indexIn(request, track));

    if (frame === undefined) {
      this.#missed.set(`${request.kind}|${request.url}|${request.us}`, request);
    }

    return frame;
  }

  #decode(byUrl: ReadonlyMap<string, ReadonlySet<number>>) {
    return Effect.forEach(
      [...byUrl],
      ([url, indexes]) =>
        Effect.gen({ self: this }, function* decodeTrack() {
          const track = yield* this.#track(url);

          const wanted = [...indexes]
            .filter((index) => !track.frames.has(index))
            .toSorted((a, b) => a - b);

          if (wanted.length > 0) {
            yield* pull(track, wanted, url);
          }
        }),
      { concurrency: 1, discard: true }
    );
  }

  #track(url: string) {
    return Effect.gen({ self: this }, function* openTrack() {
      const existing = this.#tracks.get(url);

      if (existing !== undefined) {
        return existing;
      }

      const failed = (cause: unknown) =>
        new FramesFailed({
          message: `Could not open ${url}: ${String(cause)}`,
          url,
        });

      const input = new Input({
        formats: ALL_FORMATS,
        source: this.#open(url),
      });

      const video = yield* Effect.tryPromise({
        catch: failed,
        try: () => input.getPrimaryVideoTrack(),
      });

      if (video === null) {
        return yield* failed("it has no video track");
      }

      const seconds = yield* Effect.tryPromise({
        catch: failed,
        try: () => video.computeDuration(),
      });

      const layout = this.#layouts.get(url) ?? {
        fps: DECODE_FPS,
        startUs: 0,
      };

      const track: Track = {
        cursor: undefined,
        durationUs: Math.round(seconds * 1_000_000),
        fps: layout.fps,
        frames: new Map(),
        input,
        last: undefined,
        nextIndex: 0,
        sink: new VideoSampleSink(video),
        startUs: layout.startUs,
      };

      this.#tracks.set(url, track);

      return track;
    });
  }
}
