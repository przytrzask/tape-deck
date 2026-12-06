import { NodeServices } from "@effect/platform-node";
import { describe, expect, it, layer } from "@effect/vitest";
import { AUDIO_RATE } from "@tape-deck/domain";
import { Effect, FileSystem, Path, Schema } from "effect";

import { exportCopyArgs, makeExportCopy } from "../src/export-copy.js";
import type { ExportCopyRequest } from "../src/export-copy.js";
import { mixAudio, mixAudioArgs, mixFilter } from "../src/mix-audio.js";
import type { MixRequest, MixSegment } from "../src/mix-audio.js";
import { rotationFilters } from "../src/prepare.js";
import {
  frameLumas,
  inspectMp4,
  loudestUs,
  makeFlashClip,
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
  }
);
