import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { AssetId, ProjectId, clipIdOf } from "@tape-deck/domain";
import { FIXTURE_TRIP, FixtureFootage } from "@tape-deck/media/testing";
import { Effect, FileSystem, Layer, Option, Schema } from "effect";

import { isOverlayVideo } from "../src/assets/assets.js";
import { TapeDeckConfig } from "../src/config.js";
import { listOverlays } from "../src/handlers/assets.js";
import {
  addClip,
  applyPreset,
  createProject,
  getProject,
  removeClip,
  setEffectParam,
  setLook,
  toggleEffect,
} from "../src/handlers/edits.js";
import { listProjects } from "../src/handlers/projects.js";
import { JobQueue } from "../src/jobs/job-queue.js";
import { CoreServices } from "../src/services.js";

const host = (assets: "fixture" | "unset") =>
  Layer.unwrap(
    Effect.gen(function* makeHost() {
      const fs = yield* FileSystem.FileSystem;
      const { root } = yield* FixtureFootage;
      const dataDir = yield* fs.makeTempDirectoryScoped();

      return CoreServices.pipe(
        Layer.provideMerge(
          TapeDeckConfig.configLayer({
            assetsDir: assets === "fixture" ? Option.some(root) : Option.none(),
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

const projectId = ProjectId.make("laax-test");

const landscape = clipIdOf(FIXTURE_TRIP, "DJI_20260114203205_0002_D.MP4");

const fixtureOverlay = AssetId.make(`${FIXTURE_TRIP}/DJI_0703.MP4`);

const created = createProject.handler({ name: "LAAX test" });

describe("project handlers", () => {
  it.effect("create a project from its name, empty, and list it", () =>
    Effect.gen(function* createsProject() {
      const snapshot = yield* created;

      expect(snapshot.project.id).toBe("laax-test");
      expect(snapshot.project.revision).toBe(0);
      expect(snapshot.project.clips).toEqual([]);
      expect(yield* listProjects.handler({})).toEqual([
        { id: "laax-test", name: "LAAX test", revision: 0 },
      ]);
    }).pipe(Effect.scoped, Effect.provide(host("unset")))
  );

  it.effect(
    "add a clip at full length, start its preview, and show it ready with its shooting time",
    () =>
      Effect.gen(function* addsClip() {
        yield* created;

        const added = yield* addClip.handler({ clipId: landscape, projectId });
        const [clip] = added.project.clips;
        const [media] = added.media;

        expect(added.project.revision).toBe(1);
        expect(clip?.source).toEqual({
          file: "DJI_20260114203205_0002_D.MP4",
          trip: FIXTURE_TRIP,
        });
        expect(clip?.outUs).toBeGreaterThan(900_000);
        expect(media?.preview).not.toBe("none");

        const jobs = yield* JobQueue;
        const job = yield* jobs.active("prepare", landscape);

        if (Option.isSome(job)) {
          yield* jobs.await(job.value.id);
        }

        const after = yield* getProject.handler({ projectId });

        expect(after.media[0]?.preview).toBe("ready");
        expect(after.media[0]?.previewUrl).toMatch(/preview\.mp4$/u);
        expect(after.media[0]?.takenAt).toBeDefined();

        let removed = after;

        for (const each of after.project.clips) {
          removed = yield* removeClip.handler({
            projectId,
            timelineClipId: each.id,
          });
        }

        expect(removed.project.clips).toEqual([]);
        expect(removed.project.revision).toBe(2);
      }).pipe(Effect.scoped, Effect.provide(host("unset")))
  );

  it.effect("refuse an unknown clip and leave the project as it was", () =>
    Effect.gen(function* refusesUnknownClip() {
      yield* created;

      const failure = yield* Effect.flip(
        addClip.handler({
          clipId: clipIdOf(FIXTURE_TRIP, "MISSING.MP4"),
          projectId,
        })
      );

      expect(failure._tag).toBe("ClipNotFound");
      expect((yield* getProject.handler({ projectId })).project.revision).toBe(
        0
      );
    }).pipe(Effect.scoped, Effect.provide(host("unset")))
  );

  it.effect(
    "toggle, tune and preset the look, and refuse a param out of range",
    () =>
      Effect.gen(function* editsLook() {
        yield* created;

        const once = yield* toggleEffect.handler({
          effectId: "vhs-tape",
          projectId,
        });

        const uid = once.project.look.effects[0]?.uid ?? 0;

        const tuned = yield* setEffectParam.handler({
          key: "noise",
          projectId,
          uid,
          value: 0.9,
        });

        expect(tuned.project.look.effects[0]?.params.noise).toBe(0.9);

        const refused = yield* Effect.flip(
          setEffectParam.handler({ key: "noise", projectId, uid, value: 9 })
        );

        expect(refused._tag).toBe("EditRejected");
        expect(refused.message).toContain("between 0 and 1");

        const twice = yield* toggleEffect.handler({
          effectId: "vhs-tape",
          projectId,
        });

        expect(twice.project.look.effects).toEqual([]);

        const preset = yield* applyPreset.handler({
          preset: "8MM HOME MOVIE",
          projectId,
        });

        expect(
          preset.project.look.effects.map((effect) => effect.effectId)
        ).toEqual(["camcorder", "overlay", "overlay"]);
        expect(preset.overlays.map((overlay) => overlay.preview)).toEqual([
          "none",
          "none",
        ]);
        expect(preset.project.revision).toBe(4);
      }).pipe(Effect.scoped, Effect.provide(host("unset")))
  );

  it.effect(
    "list overlay videos from the asset folder and prepare the one a look uses",
    () =>
      Effect.gen(function* preparesOverlay() {
        yield* created;

        const overlays = yield* listOverlays.handler({});

        expect(overlays.map((overlay) => overlay.id)).toContain(fixtureOverlay);
        expect(overlays.every((overlay) => isOverlayVideo(overlay.id))).toBe(
          true
        );

        const missing = yield* Effect.flip(
          toggleEffect.handler({
            effectId: "overlay",
            overlay: AssetId.make("nope/none.mp4"),
            projectId,
          })
        );

        expect(missing._tag).toBe("AssetNotFound");

        const layered = yield* toggleEffect.handler({
          effectId: "overlay",
          overlay: fixtureOverlay,
          projectId,
        });

        expect(layered.overlays[0]?.preview).toBe("preparing");

        const job = layered.overlays[0]?.job;

        if (job !== undefined) {
          yield* (yield* JobQueue).await(job.id);
        }

        const ready = yield* getProject.handler({ projectId });

        expect(ready.overlays[0]).toMatchObject({
          assetId: fixtureOverlay,
          preview: "ready",
          previewUrl: `/media/overlays/${FIXTURE_TRIP}/DJI_0703.MP4/preview.mp4`,
        });

        const look = yield* setLook.handler({
          look: { effects: [] },
          projectId,
        });

        expect(look.overlays).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(host("fixture")))
  );
});

describe("isOverlayVideo", () => {
  it.effect.prop(
    "never offers a hidden file or a transparent overlay",
    { path: Schema.String },
    ({ path }) =>
      Effect.sync(() => {
        const offered = isOverlayVideo(path);

        if (offered) {
          expect(/alpha/iu.test(path)).toBe(false);
          expect(path.split("/").some((part) => part.startsWith("."))).toBe(
            false
          );
        }
      })
  );

  it("offers opaque videos and skips the rest", () => {
    expect(isOverlayVideo("Film Burns/Burn05.mov")).toBe(true);
    expect(isOverlayVideo("Film Perforations/Perf_Alpha_Normal.mov")).toBe(
      false
    );
    expect(isOverlayVideo("EZCO-Gritty-HD/._Overlay04.mp4")).toBe(false);
    expect(isOverlayVideo("EZCO-LensVignettes/Vignette01.png")).toBe(false);
  });
});
