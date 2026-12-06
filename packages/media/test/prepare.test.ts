import { NodeServices } from "@effect/platform-node";
import { describe, expect, it, layer } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path, Ref, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import {
  pickEncoders,
  prepareArgs,
  preparePreview,
  rotationFilters,
} from "../src/prepare.js";
import type { PrepareRequest, VideoEncoder } from "../src/prepare.js";
import { probe } from "../src/probe.js";
import type { RotationValue } from "../src/probe.js";
import { FixtureFootage, makeFakeSpawner } from "../src/testing.js";
import type { FakeProcess } from "../src/testing.js";
import {
  THUMBNAIL_POINTS,
  makeThumbnail,
  thumbnailName,
} from "../src/thumbnails.js";

const request = (
  rotation: RotationValue,
  mode: PrepareRequest["mode"] = "encode"
): PrepareRequest => ({
  durationUs: 2_000_000,
  input: "/footage/trip/clip.MP4",
  mode,
  output: "/cache/clip/preview.part.mp4",
  rotation,
});

const withFake = (respond: (args: readonly string[]) => FakeProcess) =>
  Effect.gen(function* withFakeSpawner() {
    const fake = yield* makeFakeSpawner((_, args) => respond(args));

    return {
      fake,
      provide: Effect.provideService(
        ChildProcessSpawner.ChildProcessSpawner,
        fake.spawner
      ),
    };
  });

const valueAfter = (args: readonly string[], flag: string) =>
  args[args.indexOf(flag) + 1];

const ROTATIONS: readonly RotationValue[] = [0, 90, 180, -90];

describe("prepare arguments", () => {
  it.prop(
    "a rotated clip is turned by the filter and its rotation tag is reset before decoding",
    {
      encoder: Schema.Literals(["h264_videotoolbox", "libx264"]),
      rotation: Schema.Literals([0, 90, 180, -90]),
    },
    ({ encoder, rotation }) => {
      const args = prepareArgs(request(rotation), encoder);
      const filter = valueAfter(args, "-vf") ?? "";
      const turns = rotationFilters(rotation);

      expect(filter.startsWith(turns.join(","))).toBe(true);
      expect(filter).toContain("fps=30");
      expect(args.includes("-display_rotation:v:0")).toBe(rotation !== 0);

      if (rotation !== 0) {
        expect(args.indexOf("-display_rotation:v:0")).toBeLessThan(
          args.indexOf("-i")
        );
      }

      expect(valueAfter(args, "-c:v")).toBe(encoder);
      expect(args.at(-1)).toBe(request(rotation).output);
    }
  );

  it("maps each rotation tag to the turn that shows the picture upright", () => {
    expect(ROTATIONS.map(rotationFilters)).toEqual([
      [],
      ["transpose=cclock"],
      ["hflip", "vflip"],
      ["transpose=clock"],
    ]);
  });

  it("copies an upright .LRF stream as it is", () => {
    const args = prepareArgs(request(0, "copy"), "libx264");

    expect(valueAfter(args, "-c")).toBe("copy");
    expect(args).not.toContain("-vf");
    expect(args).not.toContain("-c:v");
  });

  it("prefers the hardware encoder only when ffmpeg lists it", () => {
    expect(
      pickEncoders(" V....D h264_videotoolbox VideoToolbox H.264")
    ).toEqual(["h264_videotoolbox", "libx264"]);
    expect(pickEncoders(" V....D libx264 libx264 H.264")).toEqual(["libx264"]);
  });
});

describe("preparePreview", () => {
  it.effect("falls back to libx264 when the hardware encoder fails", () =>
    Effect.gen(function* fallsBack() {
      const { fake, provide } = yield* withFake((args) =>
        valueAfter(args, "-c:v") === "h264_videotoolbox"
          ? { exitCode: 1, stderr: "Error: cannot create compression session" }
          : {
              stdout: [
                { line: "out_time_us=2000000" },
                { line: "progress=end" },
              ],
            }
      );

      const seen = yield* Ref.make<readonly number[]>([]);

      const used = yield* preparePreview(
        request(-90),
        ["h264_videotoolbox", "libx264"],
        (fraction) => Ref.update(seen, (all) => [...all, fraction])
      ).pipe(provide);

      const records = yield* fake.records;

      expect(used).toBe("libx264");
      expect(records.map((record) => valueAfter(record.args, "-c:v"))).toEqual([
        "h264_videotoolbox",
        "libx264",
      ]);
      expect(yield* Ref.get(seen)).toEqual([1]);
    })
  );

  it.effect("reports progress as a fraction of the clip length", () =>
    Effect.gen(function* reportsProgress() {
      const { provide } = yield* withFake(() => ({
        stdout: [
          { line: "frame=10" },
          { line: "out_time_us=500000" },
          { line: "progress=continue" },
          { line: "out_time_us=N/A" },
          { line: "out_time_us=1500000" },
          { line: "progress=continue" },
          { line: "progress=end" },
        ],
      }));

      const seen = yield* Ref.make<readonly number[]>([]);

      yield* preparePreview(request(0), ["libx264"], (fraction) =>
        Ref.update(seen, (all) => [...all, fraction])
      ).pipe(provide);

      expect(yield* Ref.get(seen)).toEqual([0.25, 0.75, 1]);
    })
  );

  it.effect("says what ffmpeg printed when every encoder fails", () =>
    Effect.gen(function* failsWithReason() {
      const encoders: readonly VideoEncoder[] = [
        "h264_videotoolbox",
        "libx264",
      ];

      const { fake, provide } = yield* withFake(() => ({
        exitCode: 187,
        stderr: "moov atom not found",
      }));

      const failure = yield* Effect.flip(
        preparePreview(request(0), encoders, () => Effect.void).pipe(provide)
      );

      expect(failure.message).toContain("moov atom not found");
      expect(failure.message).toContain("Fix:");
      expect((yield* fake.records).every((record) => record.released)).toBe(
        true
      );
    })
  );
});

const Fixture = FixtureFootage.layer.pipe(
  Layer.provideMerge(NodeServices.layer)
);

layer(Fixture, { excludeTestServices: true })(
  "real ffmpeg on the fixture trip",
  (fixture) => {
    fixture.effect(
      "turns a −90° clip upright and keeps only picture and sound",
      () =>
        Effect.gen(function* turnsUpright() {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const { trip } = yield* FixtureFootage;
          const out = yield* fs.makeTempDirectoryScoped();
          const output = path.join(out, "preview.mp4");

          yield* preparePreview(
            {
              durationUs: 1_000_000,
              input: path.join(trip, "DJI_20260115170814_0004_D.MP4"),
              mode: "encode",
              output,
              rotation: -90,
            },
            ["libx264"],
            () => Effect.void
          );

          const info = yield* probe(output, "preview.mp4", {
            lrf: null,
            modifiedUs: 0,
          });

          expect({
            height: info.height,
            rotation: info.rotation,
            width: info.width,
          }).toEqual({
            height: 180,
            rotation: 0,
            width: 320,
          });
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

          const streams = yield* spawner.string(
            ChildProcess.make("ffprobe", [
              "-v",
              "error",
              "-show_entries",
              "stream=codec_type",
              "-of",
              "csv=p=0",
              output,
            ])
          );

          expect(streams.trim().split("\n")).toEqual(["video", "audio"]);
        })
    );

    fixture.effect(
      "writes the three thumbnails of a portrait clip upright",
      () =>
        Effect.gen(function* writesThumbnails() {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const { trip } = yield* FixtureFootage;
          const out = yield* fs.makeTempDirectoryScoped();

          yield* Effect.all(
            THUMBNAIL_POINTS.map((point) =>
              makeThumbnail({
                durationUs: 1_000_000,
                input: path.join(trip, "DJI_20260114203350_0003_D.MP4"),
                output: path.join(out, thumbnailName(point)),
                point,
              })
            )
          );

          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

          const size = yield* spawner.string(
            ChildProcess.make("ffprobe", [
              "-v",
              "error",
              "-show_entries",
              "stream=width,height",
              "-of",
              "csv=p=0",
              path.join(out, thumbnailName(15)),
            ])
          );

          expect((yield* fs.readDirectory(out)).toSorted()).toEqual([
            "thumb-15.jpg",
            "thumb-50.jpg",
            "thumb-85.jpg",
          ]);
          expect(size.trim()).toBe("180,320");
        })
    );
  }
);
