import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import {
  CoreServices,
  JobQueue,
  TapeDeckConfig,
  addClip,
  createProject,
  listExports,
  listOverlays,
  listVersions,
  setEffectParam,
  setLook,
  setMusic,
  setSound,
  setTransition,
  startExport,
  toggleEffect,
  trimClip,
} from "@tape-deck/core";
import {
  AssetId,
  KEY_GREEN,
  Micros,
  ProjectId,
  clipIdOf,
  setInstanceOverlay,
  setInstanceParam,
} from "@tape-deck/domain";
import {
  FIXTURE_TRIP,
  FixtureFootage,
  frameLumas,
  inspectMp4,
  loudestUs,
  makeAlphaClip,
  makeColorClip,
  makeFlashClip,
  makeGreenScreenClip,
  makeToneFile,
  regionColor,
  soundLevels,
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

const WHITE_FILE = "white.mp4";

const MUSIC = "Music/01_Band_Long_Song.wav";

const PERFORATION = "Film Perforations/16mm_Perf50D_Alpha_Normal.mov";

const OPAQUE_SHARE = 0.25;

const GREEN_SCREEN = "MixedMedia/stroke_anim.mp4";

const CARD_SHARE = 0.25;

const host = Layer.unwrap(
  Effect.gen(function* makeHost() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { root } = yield* FixtureFootage;
    const dataDir = yield* fs.makeTempDirectoryScoped();
    const assetsDir = yield* fs.makeTempDirectoryScoped();
    const flashTrip = path.join(root, FLASH_TRIP);

    yield* fs.makeDirectory(path.join(assetsDir, "Film Perforations"));
    yield* makeAlphaClip(path.join(assetsDir, PERFORATION), {
      color: "magenta",
      fps: 24,
      height: 360,
      opaqueShare: OPAQUE_SHARE,
      seconds: 2,
      width: 640,
    });

    yield* fs.makeDirectory(path.join(assetsDir, "MixedMedia"));
    yield* makeGreenScreenClip(path.join(assetsDir, GREEN_SCREEN), {
      cardColor: "magenta",
      cardShare: CARD_SHARE,
      fps: 25,
      height: 360,
      seconds: 2,
      width: 640,
    });

    yield* fs.makeDirectory(path.join(assetsDir, "Music"));
    yield* makeToneFile(path.join(assetsDir, MUSIC), {
      amplitude: 0.5,
      hz: 440,
      seconds: 20,
    });

    yield* fs.makeDirectory(flashTrip, { recursive: true });
    yield* makeFlashClip(path.join(flashTrip, FLASH_FILE), {
      flashFrame: FLASH_FRAME,
      fps: FPS,
      frames: 2 * FPS,
      height: 180,
      width: 320,
    });
    yield* makeColorClip(path.join(flashTrip, WHITE_FILE), {
      color: "white",
      fps: FPS,
      height: 180,
      seconds: 1,
      width: 320,
    });

    return Layer.merge(
      CoreServices,
      PlaywrightRenderer.layer({ webRoot: WEB_ROOT })
    ).pipe(
      Layer.provideMerge(
        TapeDeckConfig.configLayer({
          assetsDir: Option.some(assetsDir),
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

const TRANSITIONS_ID = ProjectId.make("transitions-film");

const whiteFilm = Effect.gen(function* makeWhiteFilm() {
  yield* createProject.handler({ id: TRANSITIONS_ID, name: "Transitions" });

  for (let index = 0; index < 3; index += 1) {
    yield* addClip.handler({
      clipId: clipIdOf(FLASH_TRIP, WHITE_FILE),
      projectId: TRANSITIONS_ID,
    });
  }

  const withDefault = yield* setTransition.handler({
    projectId: TRANSITIONS_ID,
    transition: "STATIC",
  });

  const [first] = withDefault.project.clips;

  if (first !== undefined) {
    yield* setTransition.handler({
      projectId: TRANSITIONS_ID,
      timelineClipId: first.id,
      transition: "FADE",
    });
  }

  return yield* setMusic.handler({
    assetId: AssetId.make(MUSIC),
    gain: 1,
    projectId: TRANSITIONS_ID,
  });
});

describe.skipIf(!GPU_TESTS)("@gpu export with transitions and music", () => {
  it.effect(
    "fade to black on its cut, snow on the STATIC cut, and music for exactly the film's length, faded out at its end",
    () =>
      Effect.gen(function* exportsTransitions() {
        yield* whiteFilm;

        const job = yield* startExport.handler({ projectId: TRANSITIONS_ID });
        const finished = yield* JobQueue.use((jobs) => jobs.await(job.id));

        expect(finished.message).toBeUndefined();
        expect(finished.state).toBe("done");

        const [exported] = yield* listExports.handler({
          projectId: TRANSITIONS_ID,
        });

        const file = exported?.file ?? "";
        const facts = yield* inspectMp4(file);
        const lumas = yield* frameLumas(file);
        const levels = yield* soundLevels(file, 50_000);

        expect(facts.video.frames).toBe(3 * FPS);
        expect(
          Math.abs((facts.audio?.durationUs ?? 0) - facts.video.durationUs)
        ).toBeLessThanOrEqual(1e6 / FPS);
        expect(lumas[5]).toBeGreaterThan(200);
        expect(lumas[FPS]).toBeLessThan(12);
        expect(lumas[FPS - 8]).toBeLessThan(lumas[5] ?? 0);
        expect(lumas[FPS - 8]).toBeGreaterThan(lumas[FPS] ?? 0);
        expect(lumas[FPS + 20]).toBeGreaterThan(200);
        expect(lumas[2 * FPS - 1]).toBeLessThan(200);
        expect(lumas[2 * FPS]).toBeLessThan(200);
        expect(lumas[2 * FPS + 1]).toBeLessThan(200);
        expect(lumas[2 * FPS - 1]).toBeGreaterThan(40);
        expect(lumas[2 * FPS + 4]).toBeGreaterThan(200);
        expect(levels[10] ?? 0).toBeGreaterThan(0.25);
        expect(levels.at(-1) ?? 1).toBeLessThan(0.02);
      }).pipe(Effect.scoped, Effect.provide(host))
  );
});

const PERFORATED_ID = ProjectId.make("perforated-film");

describe.skipIf(!GPU_TESTS)("@gpu export with a transparent overlay", () => {
  it.effect(
    "a VP9-alpha perforation covers the footage only where it is opaque; the rest of the frame shows the clip",
    () =>
      Effect.gen(function* exportsPerforation() {
        yield* createProject.handler({ id: PERFORATED_ID, name: "Perforated" });
        yield* addClip.handler({
          clipId: clipIdOf(FLASH_TRIP, WHITE_FILE),
          projectId: PERFORATED_ID,
        });

        const layered = yield* toggleEffect.handler({
          effectId: "overlay",
          overlay: AssetId.make(PERFORATION),
          projectId: PERFORATED_ID,
        });

        const [layer] = layered.project.look.effects;

        expect(layer?.params.mode).toBe(6);

        yield* setEffectParam.handler({
          key: "opacity",
          projectId: PERFORATED_ID,
          uid: layer?.uid ?? 0,
          value: 1,
        });

        const job = yield* startExport.handler({ projectId: PERFORATED_ID });
        const finished = yield* JobQueue.use((jobs) => jobs.await(job.id));

        expect(finished.message).toBeUndefined();
        expect(finished.state).toBe("done");

        const [exported] = yield* listExports.handler({
          projectId: PERFORATED_ID,
        });

        const file = exported?.file ?? "";
        const facts = yield* inspectMp4(file);
        const { height, width } = facts.video;

        const band = (from: number, to: number) =>
          regionColor(file, {
            frame: 15,
            height: Math.round(height * 0.8),
            width: Math.round(width * (to - from)),
            x: Math.round(width * from),
            y: Math.round(height * 0.1),
          });

        const covered = yield* band(0.03, OPAQUE_SHARE - 0.03);
        const edge = yield* band(OPAQUE_SHARE + 0.02, OPAQUE_SHARE + 0.06);
        const open = yield* band(0.4, 0.95);

        expect(covered[0]).toBeGreaterThan(200);
        expect(covered[1]).toBeLessThan(60);
        expect(covered[2]).toBeGreaterThan(200);

        for (const channel of [...edge, ...open]) {
          expect(channel).toBeGreaterThan(225);
        }
      }).pipe(Effect.scoped, Effect.provide(host))
  );
});

const KEYED_ID = ProjectId.make("keyed-film");

describe.skipIf(!GPU_TESTS)("@gpu export with a green-screen overlay", () => {
  it.effect(
    "KEY GREEN, suggested by listOverlays, turns the green of a green-screen overlay transparent: the clip shows where the green was and the card stays",
    () =>
      Effect.gen(function* exportsKeyed() {
        const jobs = yield* JobQueue;

        yield* listOverlays.handler({});

        const thumbnails = yield* jobs.active("thumbnails", "overlays");

        if (Option.isSome(thumbnails)) {
          yield* jobs.await(thumbnails.value.id);
        }

        const summary = (yield* listOverlays.handler({})).find(
          (overlay) => overlay.id === GREEN_SCREEN
        );

        expect(summary).toMatchObject({ blend: "NORMAL", greenScreen: true });

        yield* createProject.handler({ id: KEYED_ID, name: "Keyed" });
        yield* addClip.handler({
          clipId: clipIdOf(FLASH_TRIP, WHITE_FILE),
          projectId: KEYED_ID,
        });

        const layered = yield* toggleEffect.handler({
          effectId: "overlay",
          projectId: KEYED_ID,
        });

        const uid = layered.project.look.effects[0]?.uid ?? 0;

        const keyed = setInstanceParam(
          setInstanceOverlay(
            layered.project.look,
            uid,
            Option.some(AssetId.make(GREEN_SCREEN)),
            summary
          ),
          uid,
          "opacity",
          1
        );

        expect(keyed.effects[0]?.params).toMatchObject({
          key: KEY_GREEN,
          mode: 6,
        });

        yield* setLook.handler({ look: keyed, projectId: KEYED_ID });

        const job = yield* startExport.handler({ projectId: KEYED_ID });
        const finished = yield* JobQueue.use((queue) => queue.await(job.id));

        expect(finished.message).toBeUndefined();
        expect(finished.state).toBe("done");

        const [exported] = yield* listExports.handler({ projectId: KEYED_ID });
        const file = exported?.file ?? "";
        const { height, width } = (yield* inspectMp4(file)).video;

        const band = (from: number, to: number) =>
          regionColor(file, {
            frame: 15,
            height: Math.round(height * 0.8),
            width: Math.round(width * (to - from)),
            x: Math.round(width * from),
            y: Math.round(height * 0.1),
          });

        const card = yield* band(0.03, CARD_SHARE - 0.03);
        const keyedOut = yield* band(CARD_SHARE + 0.05, 0.95);

        expect(card[0]).toBeGreaterThan(200);
        expect(card[1]).toBeLessThan(60);
        expect(card[2]).toBeGreaterThan(200);

        for (const channel of keyedOut) {
          expect(channel).toBeGreaterThan(225);
        }
      }).pipe(Effect.scoped, Effect.provide(host))
  );
});
