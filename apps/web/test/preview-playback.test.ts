import { describe, expect, it } from "@effect/vitest";
import { lookFromSteps, planFilm } from "@tape-deck/domain";
import { Option, Predicate, Schema } from "effect";

import { ClipVideos, DRIFT_S } from "../src/features/stage/clip-videos.js";
import type { PlaybackVideo } from "../src/features/stage/clip-videos.js";
import {
  startPlayback,
  tickPlaying,
} from "../src/features/stage/engine-stage.js";
import type {
  Args,
  StageEventValue,
} from "../src/features/stage/engine-stage.js";

const TICK_MS = 1000 / 60;

const LOAD_MS = 60;

const SEEK_MS = 60;

const CUT_SLACK_MS = 100;

const FILE_S = 12;

const HAVE_ENOUGH_DATA = 4;

class FakeVideo implements PlaybackVideo {
  readonly url: string;
  loop = false;
  muted = true;
  paused = true;
  readyState = 0;
  seeking = false;
  videoHeight = 720;
  videoWidth = 1280;
  volume = 1;
  #busyMs = LOAD_MS;
  #time = 0;

  constructor(url: string) {
    this.url = url;
  }

  get currentTime() {
    return this.#time;
  }

  set currentTime(seconds: number) {
    this.#time = Math.max(0, Math.min(seconds, FILE_S));
    this.seeking = true;
    this.readyState = 1;
    this.#busyMs = SEEK_MS;
  }

  pause() {
    this.paused = true;
  }

  play() {
    this.paused = false;

    return Promise.resolve();
  }

  step(ms: number) {
    if (this.#busyMs > 0) {
      this.#busyMs -= ms;

      if (this.#busyMs <= 0) {
        this.seeking = false;
        this.readyState = HAVE_ENOUGH_DATA;
      }

      return;
    }

    if (!this.paused) {
      this.#time = Math.min(this.#time + ms / 1000, FILE_S);
    }
  }
}

const Clip = Schema.Struct({
  file: Schema.Literals([0, 1]),
  inMs: Schema.Int.check(Schema.isBetween({ maximum: 7000, minimum: 0 })),
  lengthMs: Schema.Int.check(Schema.isBetween({ maximum: 4000, minimum: 300 })),
});

const Clips = Schema.Array(Clip).check(
  Schema.isMinLength(2),
  Schema.isMaxLength(5)
);

const look = lookFromSteps([{ effectId: "vhs-tape" }]);

const playThrough = (clips: typeof Clips.Type) => {
  const plan = planFilm({
    aspect: "16:9",
    clips: clips.map((clip, index) => ({
      id: `clip-${index}`,
      inUs: clip.inMs * 1000,
      look: Option.none(),
      outUs: (clip.inMs + clip.lengthMs) * 1000,
      source: `trip/file-${clip.file}.mp4`,
    })),
    fps: 30,
    framing: "fill",
    look,
  });

  const videos: FakeVideo[] = [];

  const args: Args = {
    gains: [],
    music: null,
    overlays: [],
    plan,
    playing: true,
    quality: "LIGHT",
    seek: { atUs: 0, serial: 0 },
    sources: [0, 1].map((file) => ({
      key: `trip/file-${file}.mp4`,
      url: `/media/file-${file}.mp4`,
    })),
  };

  const state = startPlayback(args);

  const frames = new ClipVideos<FakeVideo>({
    make: (url) => {
      const video = new FakeVideo(url);

      videos.push(video);

      return video;
    },
    onChange: () => {
      state.dirty = true;
    },
    unload: (video) => {
      video.pause();
    },
  });

  const events: StageEventValue[] = [];

  frames.setUrls(new Map(args.sources.map((entry) => [entry.key, entry.url])));
  frames.setPlaying(true);

  let elapsedMs = 0;

  while (state.playing && elapsedMs < plan.durationUs / 1000 + 10_000) {
    elapsedMs += TICK_MS;

    for (const video of videos) {
      video.step(TICK_MS);
    }

    tickPlaying(state, frames, (event) => {
      events.push(event);
    });
  }

  return {
    cuts: plan.segments.length - 1,
    elapsedMs,
    ended: events.some(Predicate.isTagged("Ended")),
    filmMs: plan.durationUs / 1000,
  };
};

describe("preview playback", () => {
  it.prop(
    "plays through every cut in film time, also when neighbouring clips share a source file",
    { clips: Clips },
    ({ clips }) => {
      const played = playThrough(clips);

      expect(played.ended).toBe(true);
      expect(played.elapsedMs).toBeLessThan(
        played.filmMs +
          LOAD_MS +
          SEEK_MS +
          DRIFT_S * 1000 +
          played.cuts * CUT_SLACK_MS
      );
    }
  );
});
