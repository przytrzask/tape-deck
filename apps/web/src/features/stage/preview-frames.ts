import { frameIndexAt } from "@tape-deck/domain";
import type { Segment } from "@tape-deck/domain";
import { FrameRing, MAX_GHOST_FRAMES } from "@tape-deck/engine";
import type { FrameSource } from "@tape-deck/engine";

export const PREVIEW_FPS = 30;

const HISTORY_EDGE = 480;

const SEEK_SLACK_S = 1 / 60;

const DRIFT_S = 0.25;

const READY = 2;

const VIDEO_POOL = 6;

export interface MediaUrl {
  readonly key: string;
  readonly url: string;
}

export interface PreviewMusic {
  readonly durationUs: number;
  readonly gain: number;
  readonly url: string;
}

export const MUSIC_FADE_US = 3_000_000;

export const musicLevel = (
  music: PreviewMusic,
  filmUs: number,
  tUs: number
) => {
  const playsUs = Math.min(
    music.durationUs > 0 ? music.durationUs : filmUs,
    filmUs
  );

  const fadeUs = Math.min(MUSIC_FADE_US, playsUs / 2);

  if (tUs >= playsUs || playsUs <= 0) {
    return 0;
  }

  const fade = fadeUs <= 0 ? 1 : Math.min(1, (playsUs - tUs) / fadeUs);

  return Math.max(0, Math.min(1, music.gain * fade));
};

const frameCentre = (sourceUs: number) =>
  (frameIndexAt(PREVIEW_FPS, sourceUs) + 0.5) / PREVIEW_FPS;

const makeVideo = (url: string, loop: boolean, onChange: () => void) => {
  const video = document.createElement("video");

  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.loop = loop;
  video.crossOrigin = "anonymous";
  video.addEventListener("seeked", onChange);
  video.addEventListener("loadeddata", onChange);
  video.src = url;

  return video;
};

const rejectedPlay =
  (onChange: () => void, onBlocked: () => void) =>
  (rejection: DOMException) => {
    if (rejection.name === "NotAllowedError") {
      onBlocked();
    }

    onChange();
  };

const resume = (
  video: HTMLMediaElement,
  onChange: () => void,
  onBlocked: () => void = onChange
) => {
  // oxlint-disable-next-line promise/prefer-await-to-then -- play() rejects with a DOMException when a pause interrupts it or the browser blocks sound without a click; the frame loop asks again on the next tick
  video.play().catch(rejectedPlay(onChange, onBlocked));
};

const unload = (video: HTMLMediaElement) => {
  video.pause();
  video.removeAttribute("src");
  video.load();
};

export class PreviewFrames implements FrameSource {
  readonly #history = new Map<string, FrameRing<OffscreenCanvas>>();
  readonly #onChange: () => void;
  readonly #overlays = new Map<string, HTMLVideoElement>();
  readonly #videos = new Map<string, HTMLVideoElement>();
  #music: HTMLAudioElement | undefined;
  #musicArgs: PreviewMusic | null = null;
  #filmUs = 0;
  #overlayUrls = new Map<string, string>();
  #playing = false;
  #soundBlocked = false;
  #sourceUrls = new Map<string, string>();
  #wantsHistory = false;

  constructor(onChange: () => void) {
    this.#onChange = onChange;
  }

  setMedia(sources: readonly MediaUrl[], overlays: readonly MediaUrl[]) {
    this.#sourceUrls = new Map(sources.map((entry) => [entry.key, entry.url]));
    this.#overlayUrls = new Map(
      overlays.map((entry) => [entry.key, entry.url])
    );

    for (const [asset, video] of this.#overlays) {
      if (this.#overlayUrls.get(asset) !== video.getAttribute("src")) {
        unload(video);
        this.#overlays.delete(asset);
      }
    }
  }

  setMusic(music: PreviewMusic | null, filmUs: number) {
    this.#filmUs = filmUs;

    if (music?.url !== this.#musicArgs?.url && this.#music !== undefined) {
      unload(this.#music);
      this.#music = undefined;
    }

    this.#musicArgs = music;
  }

  followMusic(tUs: number, playing: boolean) {
    const music = this.#musicArgs;

    if (music === null) {
      return;
    }

    if (this.#music === undefined) {
      const audio = document.createElement("audio");

      audio.preload = "auto";
      audio.src = music.url;
      this.#music = audio;
    }

    const audio = this.#music;
    const level = musicLevel(music, this.#filmUs, tUs);
    const wanted = tUs / 1_000_000;

    audio.volume = level;

    if (!playing || level <= 0 || this.#soundBlocked) {
      if (!audio.paused) {
        audio.pause();
      }

      return;
    }

    if (audio.readyState < READY) {
      return;
    }

    if (Math.abs(audio.currentTime - wanted) > DRIFT_S) {
      audio.currentTime = wanted;
    }

    if (audio.paused) {
      resume(audio, this.#onChange, () => {
        this.#soundBlocked = true;
      });
    }
  }

  setWantsHistory(wants: boolean) {
    this.#wantsHistory = wants;

    if (!wants) {
      for (const ring of this.#history.values()) {
        ring.clear();
      }
    }
  }

  setPlaying(playing: boolean) {
    this.#playing = playing;

    if (!playing) {
      for (const video of [
        ...this.#videos.values(),
        ...this.#overlays.values(),
      ]) {
        video.pause();
      }

      this.#music?.pause();
    }
  }

  #video(source: string): HTMLVideoElement | undefined {
    const url = this.#sourceUrls.get(source);

    return url === undefined ? url : this.#pooled(url);
  }

  #pooled(url: string) {
    const video =
      this.#videos.get(url) ?? makeVideo(url, false, this.#onChange);

    this.#videos.delete(url);
    this.#videos.set(url, video);

    for (const [key, old] of this.#videos) {
      if (this.#videos.size <= VIDEO_POOL) {
        break;
      }

      unload(old);
      this.#videos.delete(key);
    }

    return video;
  }

  cue(segment: Segment, sourceUs: number) {
    const video = this.#video(segment.source);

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

  #listen(video: HTMLVideoElement, gain: number) {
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
    const video = this.#video(segment.source);

    if (video === undefined) {
      return undefined;
    }

    const wanted = sourceUs / 1_000_000;

    this.#listen(video, gain);

    if (video.paused) {
      if (Math.abs(video.currentTime - wanted) > DRIFT_S) {
        video.currentTime = wanted;
      }

      resume(video, this.#onChange, () => {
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
    const url = this.#sourceUrls.get(segment.source);
    const video = url === undefined ? undefined : this.#videos.get(url);

    video?.pause();
  }

  source(segment: Segment, sourceUs: number): HTMLVideoElement | undefined {
    const url = this.#sourceUrls.get(segment.source);
    const video = url === undefined ? url : this.#videos.get(url);
    const ready = video !== undefined && video.readyState >= READY;

    if (ready && this.#wantsHistory) {
      this.#remember(segment.source, sourceUs, video);
    }

    return ready ? video : undefined;
  }

  #ring(source: string) {
    const existing = this.#history.get(source);

    if (existing !== undefined) {
      return existing;
    }

    const ring = new FrameRing<OffscreenCanvas>(MAX_GHOST_FRAMES * 2);

    this.#history.set(source, ring);

    return ring;
  }

  #remember(source: string, sourceUs: number, video: HTMLVideoElement) {
    const frame = frameIndexAt(PREVIEW_FPS, sourceUs);
    const ring = this.#ring(source);

    if (ring.get(frame) !== undefined || video.videoWidth === 0) {
      return;
    }

    const scale = Math.min(
      1,
      HISTORY_EDGE / Math.max(video.videoWidth, video.videoHeight)
    );

    const canvas = new OffscreenCanvas(
      Math.max(2, Math.round(video.videoWidth * scale)),
      Math.max(2, Math.round(video.videoHeight * scale))
    );

    canvas
      .getContext("2d")
      ?.drawImage(video, 0, 0, canvas.width, canvas.height);
    ring.put(frame, canvas);
  }

  history(segment: Segment, sourceUs: number) {
    const ring = this.#history.get(segment.source);
    const frame = frameIndexAt(PREVIEW_FPS, sourceUs);

    for (let back = 0; back < MAX_GHOST_FRAMES; back += 1) {
      const found = ring?.get(frame - back);

      if (found !== undefined) {
        return found;
      }
    }

    return this.source(segment, sourceUs);
  }

  #overlayVideo(asset: string): HTMLVideoElement | undefined {
    const url = this.#overlayUrls.get(asset);
    const existing = this.#overlays.get(asset);

    if (url === undefined || existing !== undefined) {
      return existing;
    }

    const video = makeVideo(url, true, this.#onChange);

    this.#overlays.set(asset, video);

    return video;
  }

  #follow(video: HTMLVideoElement, wanted: number) {
    const drift = Math.abs(video.currentTime - wanted);

    if (this.#playing) {
      if (video.paused) {
        resume(video, this.#onChange);
      }

      if (drift > DRIFT_S && drift < video.duration - DRIFT_S) {
        video.currentTime = wanted;
      }

      return;
    }

    if (!video.paused) {
      video.pause();
    }

    if (drift > SEEK_SLACK_S) {
      video.currentTime = wanted;
    }
  }

  overlay(asset: string, overlayUs: number): HTMLVideoElement | undefined {
    const video = this.#overlayVideo(asset);

    const ready =
      video !== undefined && video.readyState >= READY && video.duration > 0;

    if (ready) {
      this.#follow(video, (overlayUs / 1_000_000) % video.duration);
    }

    return ready ? video : undefined;
  }

  dispose() {
    for (const video of [
      ...this.#videos.values(),
      ...this.#overlays.values(),
    ]) {
      unload(video);
    }

    if (this.#music !== undefined) {
      unload(this.#music);
      this.#music = undefined;
    }

    this.#videos.clear();
    this.#overlays.clear();

    for (const ring of this.#history.values()) {
      ring.clear();
    }
  }
}
