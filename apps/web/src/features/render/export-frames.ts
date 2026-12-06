import {
  frameIndexAt,
  frameTimeUs,
  overlayTimeUs,
  segmentsAt,
} from "@tape-deck/domain";
import type { FilmPlan, Segment } from "@tape-deck/domain";
import { EFFECTS_BY_ID, ghostDepth, ghostWindowStart } from "@tape-deck/engine";
import type { FrameSource } from "@tape-deck/engine";
import { Effect, Option, Stream } from "effect";
import { ALL_FORMATS, Input, UrlSource, VideoSampleSink } from "mediabunny";
import type { Source, VideoSample } from "mediabunny";

import { FramesFailed } from "./frames-failed.js";

export const DECODE_FPS = 30;

export interface MediaUrl {
  readonly key: string;
  readonly url: string;
}

export interface FrameRequest {
  readonly kind: "overlay" | "source";
  readonly url: string;
  readonly us: number;
}

interface Track {
  readonly durationUs: number;
  readonly input: Input;
  readonly sink: VideoSampleSink;
}

export interface ExportFramesOptions {
  readonly open?: (url: string) => Source;
  readonly overlays: readonly MediaUrl[];
  readonly sources: readonly MediaUrl[];
}

export const sampleSeconds = (us: number) =>
  (frameIndexAt(DECODE_FPS, us) + 0.5) / DECODE_FPS;

const wrap = (us: number, durationUs: number) =>
  durationUs > 0 ? ((us % durationUs) + durationUs) % durationUs : us;

const paramOf = (
  params: Readonly<Record<string, number>>,
  key: string,
  fallback: number
) => params[key] ?? fallback;

const frameKey = (url: string, seconds: number) => `${url}|${seconds}`;

export class ExportFrames implements FrameSource {
  readonly #frames = new Map<string, VideoFrame>();
  readonly #missed = new Map<string, FrameRequest>();
  readonly #open: (url: string) => Source;
  readonly #overlayUrls: ReadonlyMap<string, string>;
  readonly #plan: FilmPlan;
  readonly #sourceUrls: ReadonlyMap<string, string>;
  readonly #tracks = new Map<string, Track>();
  readonly #durations = new Map<string, number>();

  constructor(plan: FilmPlan, options: ExportFramesOptions) {
    this.#plan = plan;
    this.#open = options.open ?? ((url) => new UrlSource(url));
    this.#sourceUrls = new Map(
      options.sources.map((entry) => [entry.key, entry.url])
    );
    this.#overlayUrls = new Map(
      options.overlays.map((entry) => [entry.key, entry.url])
    );
  }

  get missed(): readonly FrameRequest[] {
    return [...this.#missed.values()];
  }

  needs(tUs: number): readonly FrameRequest[] {
    const [active] = segmentsAt(this.#plan, tUs);

    if (active === undefined) {
      return [];
    }

    const { segment } = active;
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
    this.#missed.clear();

    return this.load(this.needs(tUs));
  }

  load(requests: readonly FrameRequest[]) {
    return Effect.gen({ self: this }, function* loadFrames() {
      const byUrl = new Map<string, Set<number>>();

      for (const request of requests) {
        const track = yield* this.#track(request.url);

        const us =
          request.kind === "overlay"
            ? wrap(request.us, track.durationUs)
            : request.us;

        const seconds = sampleSeconds(us);

        if (!this.#frames.has(frameKey(request.url, seconds))) {
          const times = byUrl.get(request.url) ?? new Set<number>();
          times.add(seconds);
          byUrl.set(request.url, times);
        }
      }

      for (const [url, times] of byUrl) {
        const track = yield* this.#track(url);
        const ordered = [...times].toSorted((a, b) => a - b);

        const samples = yield* Stream.fromAsyncIterable(
          track.sink.samplesAtTimestamps(ordered),
          (cause) =>
            new FramesFailed({
              message: `Could not decode ${url}: ${String(cause)}`,
              url,
            })
        ).pipe(Stream.runCollect);

        this.#keep(url, ordered, samples);
      }

      this.#missed.clear();
    });
  }

  release() {
    for (const frame of this.#frames.values()) {
      frame.close();
    }

    this.#frames.clear();

    for (const track of this.#tracks.values()) {
      track.input.dispose();
    }

    this.#tracks.clear();
  }

  history(segment: Segment, sourceUs: number) {
    return this.source(segment, sourceUs);
  }

  overlay(asset: string, overlayUs: number) {
    const url = this.#overlayUrls.get(asset);

    const durationUs = url === undefined ? undefined : this.#durations.get(url);

    return url === undefined
      ? undefined
      : this.#lookup(
          { kind: "overlay", url, us: overlayUs },
          durationUs === undefined ? undefined : wrap(overlayUs, durationUs)
        );
  }

  source(segment: Segment, sourceUs: number) {
    const url = this.#sourceUrls.get(segment.source);

    return url === undefined
      ? undefined
      : this.#lookup({ kind: "source", url, us: sourceUs }, sourceUs);
  }

  #lookup(request: FrameRequest, us: number | undefined) {
    const frame =
      us === undefined
        ? undefined
        : this.#frames.get(frameKey(request.url, sampleSeconds(us)));

    if (frame === undefined) {
      this.#missed.set(`${request.kind}|${request.url}|${request.us}`, request);
    }

    return frame;
  }

  #keep(
    url: string,
    ordered: readonly number[],
    samples: Iterable<VideoSample | null>
  ) {
    for (const [index, sample] of [...samples].entries()) {
      const seconds = ordered[index];

      if (sample !== null && seconds !== undefined) {
        this.#frames.set(frameKey(url, seconds), sample.toVideoFrame());
        sample.close();
      }
    }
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

      const track: Track = {
        durationUs: Math.round(seconds * 1_000_000),
        input,
        sink: new VideoSampleSink(video),
      };

      this.#tracks.set(url, track);
      this.#durations.set(url, track.durationUs);

      return track;
    });
  }
}
