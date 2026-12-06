import { NodeServices } from "@effect/platform-node";
import { describe, expect, it, layer } from "@effect/vitest";
import {
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
} from "effect";

import {
  normalizeRotation,
  probe,
  tripFiles,
  wallTimeFromLocalIso,
  wallTimeFromName,
} from "../src/probe.js";
import { FixtureFootage } from "../src/testing.js";

const wall = (iso: string) =>
  DateTime.toEpochMillis(DateTime.makeUnsafe(iso)) * 1000;

const expected = {
  "DJI_0012.MP4": {
    camera: "action-2",
    dateSource: "creation-time",
    hdr: false,
    height: 180,
    lrf: null,
    rotation: 0,
    shotAtUs: wall("2000-01-06T10:00:00Z"),
    width: 320,
  },
  "DJI_0013.MP4": {
    camera: "action-2",
    dateSource: "creation-time",
    hdr: false,
    height: 180,
    lrf: null,
    rotation: 180,
    shotAtUs: wall("2000-01-06T10:05:00Z"),
    width: 320,
  },
  "DJI_0703.MP4": {
    camera: "dji",
    dateSource: "creation-time",
    hdr: false,
    height: 180,
    lrf: null,
    rotation: 0,
    shotAtUs: wall("2023-07-01T10:00:00Z"),
    width: 320,
  },
  "DJI_20260114203205_0002_D.MP4": {
    camera: "pocket-3",
    dateSource: "file-name",
    hdr: false,
    height: 180,
    lrf: "DJI_20260114203205_0002_D.LRF",
    rotation: 0,
    shotAtUs: wall("2026-01-14T20:32:05Z"),
    width: 320,
  },
  "DJI_20260114203350_0003_D.MP4": {
    camera: "pocket-3",
    dateSource: "file-name",
    hdr: false,
    height: 320,
    lrf: null,
    rotation: 0,
    shotAtUs: wall("2026-01-14T20:33:50Z"),
    width: 180,
  },
  "DJI_20260115170814_0004_D.MP4": {
    camera: "pocket-3",
    dateSource: "file-name",
    hdr: false,
    height: 180,
    lrf: null,
    rotation: -90,
    shotAtUs: wall("2026-01-15T17:08:14Z"),
    width: 320,
  },
  "IMG_0001.MOV": {
    camera: "iphone",
    dateSource: "quicktime",
    hdr: true,
    height: 180,
    lrf: null,
    rotation: 0,
    shotAtUs: wall("2022-07-19T17:57:32Z"),
    width: 320,
  },
};

const Fixture = FixtureFootage.layer.pipe(
  Layer.provideMerge(NodeServices.layer)
);

layer(Fixture, { excludeTestServices: true })(
  "probe on the fixture trip",
  (fixture) => {
    fixture.effect(
      "pairs each video with its own .LRF and skips other files",
      () =>
        Effect.gen(function* pairsFiles() {
          const fs = yield* FileSystem.FileSystem;
          const { trip } = yield* FixtureFootage;
          const files = tripFiles(yield* fs.readDirectory(trip));

          expect(files.map((entry) => entry.file)).toEqual(
            Object.keys(expected).toSorted()
          );
        })
    );

    fixture.effect(
      "reads camera, rotation, displayed size, HDR and date of each case",
      () =>
        Effect.gen(function* readsEachCase() {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const { trip } = yield* FixtureFootage;
          const files = tripFiles(yield* fs.readDirectory(trip));

          const infos = yield* Effect.forEach(
            files,
            ({ file, lrf }) =>
              probe(path.join(trip, file), file, { lrf, modifiedUs: 0 }),
            { concurrency: 4 }
          );

          expect(
            Object.fromEntries(
              infos.map((info) => [
                info.file,
                {
                  camera: info.camera,
                  dateSource: info.dateSource,
                  hdr: info.hdr,
                  height: info.height,
                  lrf: info.lrf,
                  rotation: info.rotation,
                  shotAtUs: info.shotAtUs,
                  width: info.width,
                },
              ])
            )
          ).toEqual(expected);
          expect(infos.every((info) => info.durationUs === 1_000_000)).toBe(
            true
          );
          expect(infos.every((info) => info.fps === 30)).toBe(true);
        })
    );

    fixture.effect("names the file that ffprobe cannot read", () =>
      Effect.gen(function* namesUnreadableFile() {
        const path = yield* Path.Path;
        const { trip } = yield* FixtureFootage;
        const file = path.join(trip, "notes.txt");

        const failure = yield* Effect.flip(
          probe(file, "notes.txt", { lrf: null, modifiedUs: 0 })
        );

        expect(failure.file).toBe(file);
        expect(failure.message).toContain("Fix:");
      })
    );
  }
);

const Moment = Schema.Struct({
  day: Schema.Int.check(Schema.isBetween({ maximum: 28, minimum: 1 })),
  hour: Schema.Int.check(Schema.isBetween({ maximum: 23, minimum: 0 })),
  minute: Schema.Int.check(Schema.isBetween({ maximum: 59, minimum: 0 })),
  month: Schema.Int.check(Schema.isBetween({ maximum: 12, minimum: 1 })),
  second: Schema.Int.check(Schema.isBetween({ maximum: 59, minimum: 0 })),
  year: Schema.Int.check(Schema.isBetween({ maximum: 2099, minimum: 2000 })),
});

const two = (value: number) => String(value).padStart(2, "0");

describe("dates and rotation", () => {
  it.prop(
    "a DJI file name and a local ISO time give the same wall-clock time",
    { moment: Moment },
    ({ moment }) => {
      const stamp = `${moment.year}${two(moment.month)}${two(moment.day)}${two(moment.hour)}${two(moment.minute)}${two(moment.second)}`;
      const iso = `${moment.year}-${two(moment.month)}-${two(moment.day)}T${two(moment.hour)}:${two(moment.minute)}:${two(moment.second)}`;
      const fromName = wallTimeFromName(`DJI_${stamp}_0001_D.MP4`);

      expect(Option.isSome(fromName)).toBe(true);
      expect(fromName).toEqual(wallTimeFromLocalIso(`${iso}+0200`));
      expect(fromName).toEqual(Option.some(wall(`${iso}Z`)));
    }
  );

  it("rejects a file name whose date does not exist", () => {
    expect(wallTimeFromName("DJI_20260230120000_0001_D.MP4")).toEqual(
      Option.none()
    );
    expect(wallTimeFromName("DJI_0012.MP4")).toEqual(Option.none());
  });

  it.prop(
    "rotation snaps to a quarter turn and depends only on the turn",
    { turns: Schema.Int.check(Schema.isBetween({ maximum: 8, minimum: -8 })) },
    ({ turns }) => {
      const rotation = normalizeRotation(turns * 90);

      expect([0, 90, 180, -90]).toContain(rotation);
      expect(normalizeRotation(turns * 90 + 360)).toBe(rotation);
      expect(normalizeRotation(turns * 90 + 20)).toBe(rotation);
    }
  );

  it.prop(
    "every listed video is a visible video file, and an LRF pairs only with its own name",
    {
      names: Schema.Array(
        Schema.Literals([
          "A.MP4",
          "A.LRF",
          "b.mov",
          "B.lrf",
          "._A.MP4",
          "c.m4v",
          "C.LRF",
          "notes.txt",
          ".DS_Store",
        ])
      ),
    },
    ({ names }) => {
      const unique = [...new Set(names)];
      const files = tripFiles(unique);

      for (const { file, lrf } of files) {
        expect(file.startsWith(".")).toBe(false);
        expect(/\.(?:mp4|mov|m4v)$/iu.test(file)).toBe(true);
        expect(
          lrf === null ||
            lrf.toLowerCase() === `${file.slice(0, 1).toLowerCase()}.lrf`
        ).toBe(true);
        expect(lrf === null).toBe(
          !unique.some(
            (name) =>
              name.toLowerCase() === `${file.slice(0, 1).toLowerCase()}.lrf`
          )
        );
      }
    }
  );
});
