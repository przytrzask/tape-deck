import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import {
  CoreServices,
  Renderer,
  TapeDeckConfig,
  addClip,
  addTitle,
  applyPreset,
  createProject,
  getStill,
  removeTitle,
  saveVersion,
  setSettings,
} from "@tape-deck/core";
import { Micros, ProjectId, TitleId, clipIdOf } from "@tape-deck/domain";
import {
  FIXTURE_TRIP,
  FixtureFootage,
  regionWhiteShare,
} from "@tape-deck/media/testing";
import { Effect, FileSystem, Layer, Option, Path } from "effect";
import { Base64 } from "effect/encoding";

import { PlaywrightRenderer } from "../src/playwright-renderer.ts";

const GPU_TESTS = process.env.TAPEDECK_GPU_TESTS !== "off";

const WEB_ROOT = `${import.meta.dirname}/../../../apps/web/dist`;

const projectId = ProjectId.make("still-test");

const landscape = clipIdOf(FIXTURE_TRIP, "DJI_20260114203205_0002_D.MP4");

const host = Layer.unwrap(
  Effect.gen(function* makeHost() {
    const fs = yield* FileSystem.FileSystem;
    const { root } = yield* FixtureFootage;
    const dataDir = yield* fs.makeTempDirectoryScoped();

    return Layer.merge(
      CoreServices,
      PlaywrightRenderer.layer({ webRoot: WEB_ROOT })
    ).pipe(
      Layer.provideMerge(
        TapeDeckConfig.configLayer({
          assetsDir: Option.none(),
          dataDir,
          footageDir: Option.some(root),
          host: "127.0.0.1",
          port: 5177,
        })
      )
    );
  })
).pipe(
  Layer.provideMerge(FixtureFootage.layer),
  Layer.provideMerge(NodeServices.layer)
);

const START_OF_FRAME = new Set([0xc0, 0xc1, 0xc2]);

const jpegSize = (bytes: Uint8Array) => {
  let at = 2;

  while (at + 9 < bytes.length) {
    const marker = bytes[at + 1] ?? 0;
    const length = (bytes[at + 2] ?? 0) * 256 + (bytes[at + 3] ?? 0);

    if (START_OF_FRAME.has(marker)) {
      return {
        height: (bytes[at + 5] ?? 0) * 256 + (bytes[at + 6] ?? 0),
        width: (bytes[at + 7] ?? 0) * 256 + (bytes[at + 8] ?? 0),
      };
    }

    at += 2 + length;
  }

  return { height: 0, width: 0 };
};

const film = Effect.gen(function* makeFilm() {
  yield* createProject.handler({ id: projectId, name: "Still test" });
  yield* addClip.handler({ clipId: landscape, projectId });
  yield* applyPreset.handler({ preset: "CAMCORDER '94", projectId });
});

describe.skipIf(!GPU_TESTS)("@gpu getStill", () => {
  it.effect("render on a real GPU from the built render page", () =>
    Effect.gen(function* rendersOnGpu() {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const renderer = yield* Renderer;

      expect(
        yield* fs.exists(path.join(WEB_ROOT, "render.html")),
        "apps/web/dist/render.html exists (run pnpm build)"
      ).toBe(true);
      expect(yield* renderer.gpu).not.toMatch(
        /swiftshader|llvmpipe|software/iu
      );
    }).pipe(Effect.scoped, Effect.provide(host))
  );

  it.effect(
    "return a JPEG of the asked size, also saved under /media/stills",
    () =>
      Effect.gen(function* returnsJpeg() {
        const fs = yield* FileSystem.FileSystem;

        yield* film;

        const still = yield* getStill.handler({
          projectId,
          tUs: Micros.make(500_000),
          width: 640,
        });

        const bytes = yield* Effect.fromResult(Base64.decode(still.jpeg));

        expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
        expect(jpegSize(bytes)).toEqual({ height: 360, width: 640 });
        expect(still).toMatchObject({ height: 360, tUs: 500_000, width: 640 });
        expect(still.url).toMatch(/^\/media\/stills\/still-test\/.+\.jpg$/u);
        expect(new Uint8Array(yield* fs.readFile(still.file))).toEqual(bytes);

        const black = bytes.length < 8000;

        expect(black, "the still has picture content").toBe(false);
      }).pipe(Effect.scoped, Effect.provide(host))
  );

  it.effect(
    "follow the film's aspect, and render a saved version instead of the current film",
    () =>
      Effect.gen(function* rendersVersion() {
        yield* film;

        const version = yield* saveVersion.handler({
          label: "agent: first cut",
          projectId,
        });

        yield* setSettings.handler({ aspect: "9:16", projectId });

        const portrait = yield* getStill.handler({
          projectId,
          tUs: Micros.make(100_000),
          width: 640,
        });

        const saved = yield* getStill.handler({
          projectId,
          tUs: Micros.make(100_000),
          versionId: version.id,
          width: 640,
        });

        expect([portrait.width, portrait.height]).toEqual([360, 640]);
        expect([saved.width, saved.height]).toEqual([640, 360]);
        expect(saved.versionId).toBe(version.id);
      }).pipe(Effect.scoped, Effect.provide(host))
  );

  it.effect("refuse a film without clips with the way to fix it", () =>
    Effect.gen(function* refusesEmptyFilm() {
      yield* createProject.handler({ id: projectId, name: "Still test" });

      const failure = yield* Effect.flip(
        getStill.handler({ projectId, tUs: Micros.make(0) })
      );

      expect(failure._tag).toBe("RenderFailed");
      expect(failure.message).toMatch(/Fix: add clips/u);
    }).pipe(Effect.scoped, Effect.provide(host))
  );

  it.effect(
    "draw a title into the still only inside its time, white over the picture",
    () =>
      Effect.gen(function* drawsTitle() {
        yield* film;
        yield* addTitle.handler({
          endUs: Micros.make(750_000),
          font: "SANS",
          inUs: Micros.make(0),
          layer: "OVER",
          outUs: Micros.make(0),
          projectId,
          size: "L",
          startUs: Micros.make(250_000),
          style: "WORD",
          text: "HHHH HHHH",
        });

        const band = { frame: 0, height: 40, width: 320, x: 160, y: 160 };

        const whiteAt = (tUs: number) =>
          getStill
            .handler({ projectId, tUs: Micros.make(tUs), width: 640 })
            .pipe(
              Effect.flatMap((still) => regionWhiteShare(still.file, band, 235))
            );

        const titled = {
          after: yield* whiteAt(850_000),
          before: yield* whiteAt(100_000),
          during: yield* whiteAt(500_000),
        };

        yield* removeTitle.handler({
          projectId,
          titleId: TitleId.make("title-1"),
        });

        const plain = {
          after: yield* whiteAt(850_000),
          before: yield* whiteAt(100_000),
          during: yield* whiteAt(500_000),
        };

        expect(titled.during - plain.during).toBeGreaterThan(0.15);
        expect(titled.before).toBeCloseTo(plain.before, 3);
        expect(titled.after).toBeCloseTo(plain.after, 3);
      }).pipe(Effect.scoped, Effect.provide(host))
  );
});
