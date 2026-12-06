import { frameIndexAt } from "@tape-deck/domain";
import type { Segment } from "@tape-deck/domain";

export const PREVIEW_FPS = 30;

export const SEEK_SLACK_S = 1 / 60;

export const DRIFT_S = 0.25;

export const READY = 2;

export const VIDEO_POOL = 3;

export interface PlaybackVideo {
  currentTime: number;
  readonly error: object | null;
  muted: boolean;
  readonly paused: boolean;
  readonly pause: () => void;
  readonly play: () => Promise<void>;
  readonly readyState: number;
  readonly seeking: boolean;
  volume: number;
}

export interface Playback {
  readonly advance: (
    segment: Segment,
    sourceUs: number,
    gain?: number
  ) => number | undefined;
  readonly cue: (segment: Segment, sourceUs: number) => void;
  readonly ready: (segment: Segment) => boolean;
  readonly setPlaying: (playing: boolean) => void;
  readonly stop: (segment: Segment) => void;
}

const frameCentre = (sourceUs: number) =>
  (frameIndexAt(PREVIEW_FPS, sourceUs) + 0.5) / PREVIEW_FPS;

const rejectedPlay =
  (onChange: () => void, onBlocked: () => void) =>
  (rejection: DOMException) => {
    if (rejection.name === "NotAllowedError") {
      onBlocked();
    }

    onChange();
  };

export const resume = (
  video: Pick<PlaybackVideo, "play">,
  onChange: () => void,
  onBlocked: () => void = onChange
) => {
  // oxlint-disable-next-line promise/prefer-await-to-then -- play() rejects with a DOMException when a pause interrupts it or the browser blocks sound without a click; the frame loop asks again on the next tick
  video.play().catch(rejectedPlay(onChange, onBlocked));
};

export interface ClipVideoHooks<V extends PlaybackVideo> {
  readonly make: (url: string) => V;
  readonly onChange: () => void;
  readonly unload: (video: V) => void;
}

export class ClipVideos<V extends PlaybackVideo> implements Playback {
  readonly #hooks: ClipVideoHooks<V>;
  readonly #videos = new Map<string, V>();
  #shown: V | undefined;
  #soundBlocked = false;
  #urls = new Map<string, string>();

  constructor(hooks: ClipVideoHooks<V>) {
    this.#hooks = hooks;
  }

  get soundBlocked() {
    return this.#soundBlocked;
  }

  blockSound() {
    this.#soundBlocked = true;
  }

  setUrls(urls: ReadonlyMap<string, string>) {
    this.#urls = new Map(urls);
  }

  #slot(segment: Segment) {
    const url = this.#urls.get(segment.source);

    return url === undefined
      ? undefined
      : { slot: `${segment.clipId}\n${url}`, url };
  }

  find(segment: Segment): V | undefined {
    const found = this.#slot(segment);

    return found === undefined ? found : this.#videos.get(found.slot);
  }

  ready(segment: Segment) {
    if (this.#slot(segment) === undefined) {
      return true;
    }

    const video = this.find(segment);

    return (
      video !== undefined &&
      (video.error !== null || (video.readyState >= READY && !video.seeking))
    );
  }

  frame(segment: Segment): V | undefined {
    const video = this.find(segment);

    if (video !== undefined && video.readyState >= READY) {
      this.#shown = video;

      return video;
    }

    const held = this.#shown;

    return held !== undefined && held.readyState >= READY ? held : undefined;
  }

  #video(segment: Segment): V | undefined {
    const found = this.#slot(segment);

    if (found === undefined) {
      return undefined;
    }

    const video = this.#videos.get(found.slot) ?? this.#hooks.make(found.url);

    this.#videos.delete(found.slot);
    this.#videos.set(found.slot, video);

    for (const [slot, old] of this.#videos) {
      if (this.#videos.size <= VIDEO_POOL) {
        break;
      }

      this.#hooks.unload(old);
      this.#videos.delete(slot);

      if (old === this.#shown) {
        this.#shown = undefined;
      }
    }

    return video;
  }

  cue(segment: Segment, sourceUs: number) {
    const video = this.#video(segment);

    if (video === undefined) {
      return;
    }

    const target = frameCentre(sourceUs);

    if (!video.paused) {
      video.pause();
    }

    if (Math.abs(video.currentTime - target) > SEEK_SLACK_S) {
      video.currentTime = target;
    }
  }

  #listen(video: V, gain: number) {
    for (const other of this.#videos.values()) {
      if (other !== video) {
        other.muted = true;
      }
    }

    const level = Math.max(0, Math.min(1, gain));
    const muted = this.#soundBlocked || level <= 0;

    if (video.muted !== muted) {
      video.muted = muted;
    }

    video.volume = level;
  }

  advance(segment: Segment, sourceUs: number, gain = 0): number | undefined {
    const video = this.#video(segment);

    if (video === undefined) {
      return undefined;
    }

    const wanted = sourceUs / 1_000_000;

    this.#listen(video, gain);

    if (video.paused) {
      if (Math.abs(video.currentTime - wanted) > DRIFT_S) {
        video.currentTime = wanted;
      }

      resume(video, this.#hooks.onChange, () => {
        this.#soundBlocked = true;
        video.muted = true;
      });

      return undefined;
    }

    if (video.readyState < READY || video.seeking) {
      return undefined;
    }

    return Math.round(video.currentTime * 1_000_000);
  }

  stop(segment: Segment) {
    this.find(segment)?.pause();
  }

  setPlaying(playing: boolean) {
    if (!playing) {
      for (const video of this.#videos.values()) {
        video.pause();
      }
    }
  }

  dispose() {
    for (const video of this.#videos.values()) {
      this.#hooks.unload(video);
    }

    this.#videos.clear();
    this.#shown = undefined;
  }
}
