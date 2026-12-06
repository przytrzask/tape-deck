import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import {
  CoreServices,
  JobQueue,
  TapeDeckConfig,
  addClip,
  createProject,
  listExports,
  listVersions,
  setSound,
  startExport,
  trimClip,
} from "@tape-deck/core";
import { Micros, ProjectId, clipIdOf } from "@tape-deck/domain";
import {
  FIXTURE_TRIP,
  FixtureFootage,
  frameLumas,
  inspectMp4,
  loudestUs,
  makeFlashClip,
} from "@tape-deck/media/testing";
import { Effect, FileSystem, Layer, Option, Path } from "effect";

import { PlaywrightRenderer } from "../src/playwright-renderer.ts";

const GPU_TESTS = process.env.TAPEDECK_GPU_TESTS !== "off";

const WEB_ROOT = `${import.meta.dirname}/../../../apps/web/dist`;

const FPS = 30;

const FLASH_TRIP = "flash-trip";

const FLASH_FILE = "flash.mp4";

const FLASH_FRAME = 40;

const FLASH_IN_FRAMES = 15;

const projectId = ProjectId.make("export-film");

const host = Layer.unwrap(
  Effect.gen(function* makeHost() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { root } = yield* FixtureFootage;
    const dataDir = yield* fs.makeTempDirectoryScoped();
    const flashTrip = path.join(root, FLASH_TRIP);

    yield* fs.makeDirectory(flashTrip, { recursive: true });
    yield* makeFlashClip(path.join(flashTrip, FLASH_FILE), {
      flashFrame: FLASH_FRAME,
      fps: FPS,
      frames: 2 * FPS,
      height: 180,
      width: 320,
    });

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

const film = Effect.gen(function* makeFilm() {
  yield* createProject.handler({ id: projectId, name: "Export film" });
  yield* addClip.handler({
    clipId: clipIdOf(FIXTURE_TRIP, "DJI_20260114203205_0002_D.MP4"),
    projectId,
  });

  const withFlash = yield* addClip.handler({
    clipId: clipIdOf(FLASH_TRIP, FLASH_FILE),
    projectId,
  });

  const [, flash] = withFlash.project.clips;

  if (flash !== undefined) {
    yield* trimClip.handler({
      inUs: Micros.make((FLASH_IN_FRAMES * 1_000_000) / FPS),
      outUs: flash.outUs,
      projectId,
      timelineClipId: flash.id,
    });
    yield* setSound.handler({ gain: 1, projectId, timelineClipId: flash.id });
  }

  return yield* addClip.handler({
    clipId: clipIdOf(FIXTURE_TRIP, "DJI_0013.MP4"),
    projectId,
  });
});

describe.skipIf(!GPU_TESTS)("@gpu export", () => {
  it.effect(
    "export a 3-clip film frame-exact: every frame once at a constant step, H.264 High + AAC in sync, the flash on its frame",
    () =>
      Effect.gen(function* exportsFilm() {
        yield* film;

        const job = yield* startExport.handler({ projectId });
        const finished = yield* JobQueue.use((jobs) => jobs.await(job.id));

        expect(finished.message).toBeUndefined();
        expect(finished.state).toBe("done");

        const [exported] = yield* listExports.handler({ projectId });
        const frames = FPS + (2 * FPS - FLASH_IN_FRAMES) + FPS;
        const flashAt = FPS + FLASH_FRAME - FLASH_IN_FRAMES;

        expect(exported).toMatchObject({
          frames,
          height: 1080,
          name: "export-film-v1.mp4",
          width: 1920,
        });

        const file = exported?.file ?? "";
        const facts = yield* inspectMp4(file);

        expect(facts.video).toMatchObject({
          codec: "h264",
          frames,
          height: 1080,
          profile: "High",
          tag: "avc1",
          width: 1920,
        });
        expect(facts.video.steps).toEqual([Math.round(1e6 / FPS)]);
        expect(facts.audio).toMatchObject({ codec: "aac", sampleRate: 48_000 });
        expect(
          Math.abs((facts.audio?.durationUs ?? 0) - facts.video.durationUs)
        ).toBeLessThanOrEqual(1e6 / FPS);

        const lumas = yield* frameLumas(file);
        const brightest = lumas.indexOf(Math.max(...lumas));
        const sound = yield* loudestUs(file);

        expect(lumas).toHaveLength(frames);
        expect(brightest).toBe(flashAt);
        expect(lumas[flashAt]).toBeGreaterThan(200);
        expect(lumas[flashAt - 1]).toBeLessThan(40);
        expect(lumas[flashAt + 1]).toBeLessThan(40);
        expect(Math.abs(sound.us - (flashAt * 1e6) / FPS)).toBeLessThan(
          1e6 / FPS
        );

        const [version] = yield* listVersions.handler({ projectId });

        expect(version).toMatchObject({
          id: exported?.versionId,
          label: "exported v1",
        });
      }).pipe(Effect.scoped, Effect.provide(host))
  );
});
