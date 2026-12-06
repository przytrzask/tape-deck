import { NodeServices } from "@effect/platform-node";
import { describe, expect, it, layer } from "@effect/vitest";
import { AUDIO_RATE } from "@tape-deck/domain";
import { Effect, FileSystem, Path, Schema } from "effect";

import { exportCopyArgs, makeExportCopy } from "../src/export-copy.js";
import type { ExportCopyRequest } from "../src/export-copy.js";
import {
  MUSIC_FADE_US,
  mixAudio,
  mixAudioArgs,
  mixFilter,
  musicSpan,
} from "../src/mix-audio.js";
import type { MixRequest, MixSegment } from "../src/mix-audio.js";
import { rotationFilters } from "../src/prepare.js";
import {
  frameLumas,
  inspectMp4,
  loudestUs,
  makeFlashClip,
  makeToneFile,
  soundLevels,
} from "../src/testing.js";

const valueAfter = (args: readonly string[], flag: string) =>
  args[args.indexOf(flag) + 1];

const copyRequest = (
  change: Partial<ExportCopyRequest> = {}
): ExportCopyRequest => ({
  audio: "/work/copy-1.wav",
  durationUs: 4_000_000,
  edge: 1920,
  fps: 30,
  input: "/footage/trip/clip.MP4",
  rotation: 0,
  startUs: 2_000_000,
  video: "/work/copy-1.mp4",
  ...change,
});

const sampleAt = (us: number) => Math.round((us * AUDIO_RATE) / 1_000_000);

describe("export copy arguments", () => {
  it.prop(
    "seek and length are input options, the copy is resampled to the film's frame rate and the sound goes to its own WAV",
    {
      audio: Schema.Boolean,
      edge: Schema.Literals([1920, 3840]),
      encoder: Schema.Literals(["h264_videotoolbox", "libx264"]),
      fps: Schema.Literals([25, 30, 60]),
      rotation: Schema.Literals([0, 90, 180, -90]),
      startUs: Schema.Int.check(Schema.isBetween({ maximum: 9e8, minimum: 0 })),
    },
    ({ audio, edge, encoder, fps, rotation, startUs }) => {
      const request = copyRequest({
        audio: audio ? "/work/copy.wav" : null,
        edge,
        fps,
        rotation,
        startUs,
      });

      const args = exportCopyArgs(request, encoder);
      const input = args.indexOf("-i");
      const filter = valueAfter(args, "-vf") ?? "";

      expect(args.includes("-ss")).toBe(startUs > 0);

      if (startUs > 0) {
        expect(args.indexOf("-ss")).toBeLessThan(input);
        expect(Number(valueAfter(args, "-ss")) * 1e6).toBeCloseTo(startUs, 0);
      }

      expect(args.indexOf("-t")).toBeLessThan(input);
      expect(args.includes("-display_rotation:v:0")).toBe(rotation !== 0);
      expect(filter.startsWith(rotationFilters(rotation).join(","))).toBe(true);
      expect(filter).toContain(`min(${edge},iw)`);
      expect(filter).toContain(`fps=${fps},format=yuv420p`);
      expect(valueAfter(args, "-c:v")).toBe(encoder);
      expect(valueAfter(args, "-profile:v")).toBe("high");
      expect(args.includes("/work/copy.wav")).toBe(audio);
      expect(args.indexOf(request.video)).toBeLessThan(
        audio ? args.indexOf("/work/copy.wav") : args.length
      );
    }
  );
});

const Segments = Schema.Array(
  Schema.Struct({
    audible: Schema.Boolean,
    fromUs: Schema.Int.check(Schema.isBetween({ maximum: 5e7, minimum: 0 })),
    gain: Schema.Literals([0, 0.2, 1, 1.5]),
    lengthUs: Schema.Int.check(
      Schema.isBetween({ maximum: 8e6, minimum: 1000 })
    ),
  })
).check(Schema.isMaxLength(12));

const mixOf = (drawn: typeof Segments.Type) => {
  let startUs = 0;

  const segments = drawn.map((segment, index): MixSegment => {
    const made: MixSegment = {
      endUs: startUs + segment.lengthUs,
      gain: segment.gain,
      sound: segment.audible
        ? { file: `/work/copy-${index}.wav`, fromUs: segment.fromUs }
        : null,
      startUs,
    };

    startUs += segment.lengthUs;

    return made;
  });

  const request: MixRequest = {
    output: "/exports/film.mp4",
    samples: sampleAt(startUs) + 100,
    segments,
    video: "/work/video.mp4",
  };

  return { request, segments };
};

describe("mix filter graph", () => {
  it.prop(
    "trims each clip's sound to its segment, applies its gain, concatenates in order and pads to the film's length",
    { drawn: Segments },
    ({ drawn }) => {
      const { request, segments } = mixOf(drawn);
      const graph = mixFilter(request);
      const parts = graph.split(";");

      const audible = segments.filter(
        (segment) => segment.sound !== null && segment.gain > 0
      );

      const args = mixAudioArgs(request);

      expect(args.filter((word) => word === "-i")).toHaveLength(
        1 + audible.length
      );
      expect(valueAfter(args, "-c:v")).toBe("copy");
      expect(valueAfter(args, "-c:a")).toBe("aac");

      let input = 1;

      for (const [index, segment] of segments.entries()) {
        const part = parts[index] ?? "";
        const samples = sampleAt(segment.endUs) - sampleAt(segment.startUs);

        expect(part.endsWith(`atrim=end_sample=${samples}[s${index}]`)).toBe(
          true
        );

        if (segment.sound !== null && segment.gain > 0) {
          const from = sampleAt(segment.sound.fromUs);

          expect(part).toContain(
            `[${input}:a]atrim=start_sample=${from}:end_sample=${from + samples}`
          );
          expect(part).toContain(`volume=${segment.gain}`);
          input += 1;
        } else {
          expect(part.startsWith("anullsrc=")).toBe(true);
        }
      }

      const last = parts.at(-1) ?? "";

      if (segments.length > 0) {
        expect(last).toContain(
          `${segments.map((_, index) => `[s${index}]`).join("")}concat=n=${segments.length}:v=0:a=1`
        );
      }

      expect(
        last.endsWith(
          `apad=whole_len=${request.samples},atrim=end_sample=${request.samples}[aout]`
        )
      ).toBe(true);
    }
  );

  it.prop(
    "lays the music under the clip sound as the last input, cut to the film and faded out where it stops",
    {
      drawn: Segments,
      gain: Schema.Literals([0.3, 1, 2]),
      musicUs: Schema.Int.check(
        Schema.isBetween({ maximum: 4e8, minimum: 10_000 })
      ),
    },
    ({ drawn, gain, musicUs }) => {
      const { request: plain, segments } = mixOf(drawn);
      const music = { durationUs: musicUs, file: "/assets/song.wav", gain };
      const request: MixRequest = { ...plain, music };
      const args = mixAudioArgs(request);

      const inputs = args.flatMap((word, index) =>
        word === "-i" ? [args[index + 1]] : []
      );

      const graph = mixFilter(request);
      const parts = graph.split(";");
      const span = musicSpan(music, request.samples);

      const audible = segments.filter(
        (segment) => segment.sound !== null && segment.gain > 0
      ).length;

      expect(inputs).toHaveLength(2 + audible);
      expect(inputs.at(-1)).toBe(music.file);
      expect(span.playSamples).toBe(
        Math.min(sampleAt(musicUs), request.samples)
      );
      expect(span.fadeStart + span.fadeSamples).toBe(span.playSamples);
      expect(span.fadeSamples).toBeLessThanOrEqual(sampleAt(MUSIC_FADE_US));
      expect(span.fadeSamples).toBeLessThanOrEqual(span.playSamples / 2);

      const chain = parts.at(-2) ?? "";

      expect(chain).toContain(
        `[${1 + audible}:a]atrim=end_sample=${span.playSamples}`
      );
      expect(chain).toContain(`volume=${gain}`);
      expect(chain.endsWith(`atrim=end_sample=${request.samples}[music]`)).toBe(
        true
      );
      expect(parts.at(-1)).toContain(
        "[clips][music]amix=inputs=2:duration=first:dropout_transition=0:normalize=0"
      );
      expect(
        parts
          .at(-1)
          ?.endsWith(
            `apad=whole_len=${request.samples},atrim=end_sample=${request.samples}[aout]`
          )
      ).toBe(true);
      expect(mixFilter({ ...plain, music: { ...music, gain: 0 } })).toBe(
        mixFilter(plain)
      );
    }
  );

  it("sums segment lengths in samples without drift", () => {
    const { request } = mixOf(
      Array.from({ length: 7 }, () => ({
        audible: true,
        fromUs: 0,
        gain: 1 as const,
        lengthUs: 1_000_033,
      }))
    );

    const total = mixFilter(request)
      .split(";")
      .slice(0, 7)
      .map((part) =>
        Number(
          /end_sample=(?<samples>\d+)\[s/u.exec(part)?.groups?.samples ?? 0
        )
      )
      .reduce((sum, value) => sum + value, 0);

    expect(total).toBe(sampleAt(7 * 1_000_033));
  });
});

const FPS = 30;

layer(NodeServices.layer, { excludeTestServices: true })(
  "real ffmpeg",
  (real) => {
    real.effect(
      "an export copy from 0.5 s starts on the frame shown at 0.5 s, and its sound is the clip's sound from 0.5 s",
      () =>
        Effect.gen(function* copiesFromOffset() {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped();
          const clip = path.join(dir, "flash.mp4");
          const video = path.join(dir, "copy.mp4");
          const audio = path.join(dir, "copy.wav");

          yield* makeFlashClip(clip, {
            flashFrame: 40,
            fps: FPS,
            frames: 60,
            height: 90,
            width: 160,
          });

          yield* makeExportCopy(
            {
              audio,
              durationUs: 1_500_000,
              edge: 1920,
              fps: FPS,
              input: clip,
              rotation: 0,
              startUs: 500_000,
              video,
            },
            ["libx264"],
            () => Effect.void
          );

          const facts = yield* inspectMp4(video);
          const lumas = yield* frameLumas(video);
          const flash = lumas.indexOf(Math.max(...lumas));
          const sound = yield* loudestUs(audio);

          expect(facts.video).toMatchObject({
            frames: 45,
            height: 90,
            profile: "High",
            width: 160,
          });
          expect(facts.video.steps).toEqual([33_333]);
          expect(flash).toBe(40 - 15);
          expect(Math.abs(sound.us - (flash * 1e6) / FPS)).toBeLessThan(
            1e6 / FPS
          );
        })
    );

    real.effect(
      "the mix keeps the picture, pads silence to the film's length and puts each clip's sound where its segment plays",
      () =>
        Effect.gen(function* mixesSound() {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped();
          const clip = path.join(dir, "flash.mp4");
          const video = path.join(dir, "copy.mp4");
          const audio = path.join(dir, "copy.wav");
          const output = path.join(dir, "film.mp4");

          yield* makeFlashClip(clip, {
            flashFrame: 10,
            fps: FPS,
            frames: 30,
            height: 90,
            width: 160,
          });

          yield* makeExportCopy(
            {
              audio,
              durationUs: 1_000_000,
              edge: 1920,
              fps: FPS,
              input: clip,
              rotation: 0,
              startUs: 0,
              video,
            },
            ["libx264"],
            () => Effect.void
          );

          const samples = sampleAt(2_000_000);

          yield* mixAudio(
            {
              output,
              samples,
              segments: [
                { endUs: 1_000_000, gain: 0, sound: null, startUs: 0 },
                {
                  endUs: 2_000_000,
                  gain: 1,
                  sound: { file: audio, fromUs: 0 },
                  startUs: 1_000_000,
                },
              ],
              video,
            },
            () => Effect.void
          );

          const facts = yield* inspectMp4(output);
          const sound = yield* loudestUs(output);

          expect(facts.audio).toMatchObject({
            codec: "aac",
            sampleRate: AUDIO_RATE,
          });
          expect(
            Math.abs((facts.audio?.durationUs ?? 0) - 2_000_000)
          ).toBeLessThan(1e6 / FPS);
          expect(facts.video.frames).toBe(30);
          expect(Math.abs(sound.us - (1_000_000 + 10e6 / FPS))).toBeLessThan(
            1e6 / FPS
          );
        })
    );

    real.effect(
      "music longer than the film plays at full level and fades out to silence exactly at the film's end",
      () =>
        Effect.gen(function* fadesAtFilmEnd() {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped();
          const clip = path.join(dir, "black.mp4");
          const song = path.join(dir, "song.wav");
          const output = path.join(dir, "film.mp4");
          const filmUs = 8_000_000;

          yield* makeFlashClip(clip, {
            flashFrame: 1000,
            fps: FPS,
            frames: (filmUs * FPS) / 1e6,
            height: 90,
            width: 160,
          });
          yield* makeToneFile(song, { amplitude: 0.5, hz: 440, seconds: 12 });

          yield* mixAudio(
            {
              music: { durationUs: 12_000_000, file: song, gain: 1 },
              output,
              samples: sampleAt(filmUs),
              segments: [{ endUs: filmUs, gain: 1, sound: null, startUs: 0 }],
              video: clip,
            },
            () => Effect.void
          );

          const facts = yield* inspectMp4(output);
          const levels = yield* soundLevels(output, 100_000);
          const full = 0.5 / Math.SQRT2;

          expect(
            Math.abs((facts.audio?.durationUs ?? 0) - filmUs)
          ).toBeLessThan(1e6 / FPS);
          expect(levels[20] ?? 0).toBeGreaterThan(full * 0.9);
          expect(levels[45] ?? 0).toBeGreaterThan(full * 0.9);
          expect(levels[65] ?? 0).toBeLessThan(full * 0.8);
          expect(levels[65] ?? 0).toBeGreaterThan(full * 0.2);
          expect(levels.at(-1) ?? 1).toBeLessThan(full * 0.1);
        })
    );

    real.effect(
      "music shorter than the film fades out at its own end, and the rest of the film has clip sound only",
      () =>
        Effect.gen(function* fadesAtMusicEnd() {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped();
          const clip = path.join(dir, "black.mp4");
          const song = path.join(dir, "song.wav");
          const output = path.join(dir, "film.mp4");
          const filmUs = 4_000_000;

          yield* makeFlashClip(clip, {
            flashFrame: 1000,
            fps: FPS,
            frames: (filmUs * FPS) / 1e6,
            height: 90,
            width: 160,
          });
          yield* makeToneFile(song, { amplitude: 0.5, hz: 440, seconds: 2 });

          yield* mixAudio(
            {
              music: { durationUs: 2_000_000, file: song, gain: 0.5 },
              output,
              samples: sampleAt(filmUs),
              segments: [{ endUs: filmUs, gain: 1, sound: null, startUs: 0 }],
              video: clip,
            },
            () => Effect.void
          );

          const facts = yield* inspectMp4(output);
          const levels = yield* soundLevels(output, 100_000);
          const half = (0.5 * 0.5) / Math.SQRT2;

          expect(
            Math.abs((facts.audio?.durationUs ?? 0) - filmUs)
          ).toBeLessThan(1e6 / FPS);
          expect(levels[2] ?? 0).toBeGreaterThan(half * 0.8);
          expect(levels[2] ?? 0).toBeLessThan(half * 1.2);
          expect(levels[18] ?? 1).toBeLessThan(half * 0.3);
          expect(Math.max(...levels.slice(21))).toBeLessThan(0.01);
        })
    );
  }
);
