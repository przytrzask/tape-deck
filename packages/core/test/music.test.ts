import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { AssetId, Micros, ProjectId, clipIdOf } from "@tape-deck/domain";
import {
  FIXTURE_TRIP,
  FixtureFootage,
  makeToneFile,
} from "@tape-deck/media/testing";
import { Effect, FileSystem, Layer, Option, Path } from "effect";

import { isMusicFile } from "../src/assets/assets.js";
import { TapeDeckConfig } from "../src/config.js";
import { listMusic } from "../src/handlers/assets.js";
import {
  addClip,
  createProject,
  getProject,
  setMusic,
  setTransition,
  splitClip,
  undo,
} from "../src/handlers/edits.js";
import { JobQueue } from "../src/jobs/job-queue.js";
import { CoreServices } from "../src/services.js";

const SONG = "EZCO-ElleAzar/08_ElleAzar_Reborn.wav";

const INSTRUMENTAL = "EZCO-ElleAzar/08_ElleAzar_Reborn_Instrumental.wav";

const host = Layer.unwrap(
  Effect.gen(function* makeHost() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { root } = yield* FixtureFootage;
    const dataDir = yield* fs.makeTempDirectoryScoped();
    const assetsDir = yield* fs.makeTempDirectoryScoped();

    for (const folder of ["EZCO-ElleAzar", "Toolbox/SFX"]) {
      yield* fs.makeDirectory(path.join(assetsDir, folder), {
        recursive: true,
      });
    }

    yield* makeToneFile(path.join(assetsDir, SONG), {
      amplitude: 0.3,
      hz: 330,
      seconds: 2,
    });
    yield* makeToneFile(path.join(assetsDir, INSTRUMENTAL), {
      amplitude: 0.3,
      hz: 440,
      seconds: 3,
    });
    yield* makeToneFile(path.join(assetsDir, "Toolbox/SFX/Boom.wav"), {
      amplitude: 0.3,
      hz: 60,
      seconds: 1,
    });
    yield* fs.writeFileString(path.join(assetsDir, "EZCO-ElleAzar/.x.wav"), "");

    return CoreServices.pipe(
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

const projectId = ProjectId.make("music-test");

const landscape = clipIdOf(FIXTURE_TRIP, "DJI_20260114203205_0002_D.MP4");

describe("music tracks", () => {
  it("are audio files outside hidden and SFX folders", () => {
    expect(isMusicFile(SONG)).toBe(true);
    expect(isMusicFile("Music/holiday.MP3")).toBe(true);
    expect(isMusicFile("Toolbox/SFX/Boom.wav")).toBe(false);
    expect(isMusicFile("EZCO-ElleAzar/.x.wav")).toBe(false);
    expect(isMusicFile("EZCO-ElleAzar/clip.mp4")).toBe(false);
  });

  it.effect(
    "are listed with their length and title, and the one a project uses gets a browser copy",
    () =>
      Effect.gen(function* picksMusic() {
        const tracks = yield* listMusic.handler({});

        expect(
          tracks.map((track) => [
            track.id,
            track.title,
            track.durationUs,
            track.instrumental,
          ])
        ).toEqual([
          [INSTRUMENTAL, "ElleAzar · Reborn (instrumental)", 3_000_000, true],
          [SONG, "ElleAzar · Reborn", 2_000_000, false],
        ]);

        yield* createProject.handler({ id: projectId, name: "Music test" });

        const missing = yield* Effect.flip(
          setMusic.handler({
            assetId: AssetId.make("Toolbox/SFX/Boom.wav"),
            projectId,
          })
        );

        expect(missing._tag).toBe("AssetNotFound");
        expect(missing.message).toContain("Fix:");

        const picked = yield* setMusic.handler({
          assetId: AssetId.make(INSTRUMENTAL),
          projectId,
        });

        expect(picked.project.music).toEqual(
          Option.some({ assetId: INSTRUMENTAL, gain: 1 })
        );
        expect(picked.music).toMatchObject({
          assetId: INSTRUMENTAL,
          title: "ElleAzar · Reborn (instrumental)",
        });

        const job = picked.music?.job;

        if (job !== undefined) {
          yield* (yield* JobQueue).await(job.id);
        }

        const ready = yield* getProject.handler({ projectId });

        expect(ready.music).toMatchObject({
          preview: "ready",
          previewUrl:
            "/media/music/EZCO-ElleAzar/08_ElleAzar_Reborn_Instrumental.wav/preview.m4a",
        });
        expect(
          Math.abs((ready.music?.durationUs ?? 0) - 3_000_000)
        ).toBeLessThan(50_000);

        const louder = yield* setMusic.handler({
          assetId: AssetId.make(INSTRUMENTAL),
          gain: 0.8,
          projectId,
        });

        expect(louder.project.music).toEqual(
          Option.some({ assetId: INSTRUMENTAL, gain: 0.8 })
        );

        const none = yield* setMusic.handler({ assetId: null, projectId });

        expect(none.project.music).toEqual(Option.none());
        expect(none.music).toBeUndefined();

        const back = yield* undo.handler({ projectId });

        expect(back.project.music).toEqual(louder.project.music);
      }).pipe(Effect.scoped, Effect.provide(host))
  );
});

describe("transitions", () => {
  it.effect(
    "set the film default and one cut, survive a split on its second part, and refuse a missing clip",
    () =>
      Effect.gen(function* setsTransitions() {
        yield* createProject.handler({ id: projectId, name: "Music test" });
        yield* addClip.handler({ clipId: landscape, projectId });

        const two = yield* addClip.handler({ clipId: landscape, projectId });

        const first = yield* Effect.fromOption(
          Option.fromUndefinedOr(two.project.clips[0])
        ).pipe(Effect.orDie);

        const film = yield* setTransition.handler({
          projectId,
          transition: "STATIC",
        });

        expect(film.project.defaultTransition).toBe("STATIC");

        const own = yield* setTransition.handler({
          projectId,
          timelineClipId: first.id,
          transition: "TRACKING_GLITCH",
        });

        expect(own.project.clips[0]?.transitionToNext).toEqual(
          Option.some("TRACKING_GLITCH")
        );

        const split = yield* splitClip.handler({
          atUs: Micros.make(Math.round((first.inUs + first.outUs) / 2)),
          projectId,
          timelineClipId: first.id,
        });

        expect(
          split.project.clips.map((clip) => clip.transitionToNext)
        ).toEqual([
          Option.none(),
          Option.some("TRACKING_GLITCH"),
          Option.none(),
        ]);

        const refused = yield* Effect.flip(
          setTransition.handler({
            projectId,
            timelineClipId: first.id,
            transition: "FADE",
          })
        );

        expect(refused._tag).toBe("EditRejected");

        const cleared = yield* Effect.flip(
          setTransition.handler({ projectId, transition: null })
        );

        expect(cleared.message).toContain("Fix:");
      }).pipe(Effect.scoped, Effect.provide(host))
  );
});
