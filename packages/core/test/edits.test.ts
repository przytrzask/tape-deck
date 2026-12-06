import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import {
  AssetId,
  Micros,
  ProjectId,
  clipIdOf,
  frameIndexAt,
  frameTimeUs,
  ownLookOf,
} from "@tape-deck/domain";
import { FIXTURE_TRIP, FixtureFootage } from "@tape-deck/media/testing";
import { Effect, FileSystem, Layer, Option } from "effect";

import { isOverlayVideo } from "../src/assets/overlay-index.js";
import { TapeDeckConfig } from "../src/config.js";
import { listOverlays } from "../src/handlers/assets.js";
import {
  addClip,
  addTitle,
  applyPreset,
  createProject,
  getProject,
  moveClip,
  moveTitle,
  redo,
  removeClip,
  removeTitle,
  setClipLook,
  setEffectParam,
  setLook,
  setSettings,
  setSound,
  splitClip,
  toggleEffect,
  trimClip,
  undo,
  updateTitle,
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
          previewUrl: `/media/overlays/${FIXTURE_TRIP}/DJI_0703.MP4/overlay.mp4`,
        });

        const look = yield* setLook.handler({
          look: { effects: [] },
          projectId,
        });

        expect(look.overlays).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(host("fixture")))
  );
});

const must = <A>(value: A | undefined, what: string) =>
  value === undefined ? Effect.die(`expected ${what}`) : Effect.succeed(value);

const lengthOf = (clips: readonly { inUs: number; outUs: number }[]) =>
  clips.reduce((sum, clip) => sum + clip.outUs - clip.inUs, 0);

const twoClips = Effect.gen(function* twoClipsEffect() {
  yield* created;
  yield* addClip.handler({ clipId: landscape, projectId });

  return yield* addClip.handler({ clipId: landscape, projectId });
});

describe("timeline handlers", () => {
  it.effect(
    "trim and split on the clip's frames from the trip index, and move",
    () =>
      Effect.gen(function* editsTimeline() {
        const two = yield* twoClips;
        const [first, second] = two.project.clips;
        const [media] = two.media;
        const head = yield* must(first, "the first clip");
        const fps = media?.fps ?? 0;
        const wantFrame = Math.round((100_123 * fps) / 1_000_000);

        expect(fps).toBeGreaterThan(0);
        expect(media?.durationUs).toBe(head.outUs);

        const trimmed = yield* trimClip.handler({
          inUs: Micros.make(100_123),
          outUs: Micros.make(800_000),
          projectId,
          timelineClipId: head.id,
        });

        const [cut] = trimmed.project.clips;

        expect(cut?.inUs).toBe(frameTimeUs(fps, wantFrame));
        expect(frameIndexAt(fps, cut?.inUs ?? 0)).toBe(wantFrame);

        const split = yield* splitClip.handler({
          atUs: Micros.make(400_000),
          projectId,
          timelineClipId: head.id,
        });

        expect(split.project.clips).toHaveLength(3);
        expect(lengthOf(split.project.clips.slice(0, 2))).toBe(
          lengthOf(trimmed.project.clips.slice(0, 1))
        );

        const moved = yield* moveClip.handler({
          projectId,
          timelineClipId: (yield* must(second, "the second clip")).id,
          toIndex: 0,
        });

        expect(moved.project.clips[0]?.id).toBe(second?.id);

        const refused = yield* Effect.flip(
          splitClip.handler({
            atUs: Micros.make(0),
            projectId,
            timelineClipId: (yield* must(moved.project.clips[1], "a half")).id,
          })
        );

        expect(refused.message).toContain("Fix:");
      }).pipe(Effect.scoped, Effect.provide(host("unset")))
  );

  it.effect(
    "own look, sound and settings land, and undo and redo walk them back",
    () =>
      Effect.gen(function* undoesTimeline() {
        const two = yield* twoClips;
        const [, tail] = two.project.clips;
        const clip = yield* must(tail, "the second clip");

        const own = yield* setClipLook.handler({
          look: ownLookOf(two.project),
          projectId,
          timelineClipId: clip.id,
        });

        const sound = yield* setSound.handler({
          gain: 0,
          projectId,
          timelineClipId: clip.id,
        });

        const wide = yield* setSettings.handler({
          aspect: "9:16",
          framing: "fit",
          projectId,
        });

        expect(Option.isSome(own.project.clips[1]?.look ?? Option.none())).toBe(
          true
        );
        expect(sound.project.clips[1]?.sound).toEqual(Option.some(0));
        expect(wide.project.settings).toMatchObject({
          aspect: "9:16",
          framing: "fit",
        });
        expect(wide.history).toEqual({ redo: 0, undo: 5 });

        yield* undo.handler({ projectId });
        yield* undo.handler({ projectId });

        const back = yield* undo.handler({ projectId });

        expect(back.project.clips).toEqual(two.project.clips);
        expect(back.project.settings.aspect).toBe("16:9");
        expect(back.history).toEqual({ redo: 3, undo: 2 });

        const again = yield* redo.handler({ projectId });

        expect(again.project.clips[1]?.look).toEqual(
          own.project.clips[1]?.look
        );
        expect(again.project.revision).toBe(back.project.revision + 1);
      }).pipe(Effect.scoped, Effect.provide(host("unset")))
  );

  it.effect(
    "titles are saved with the project, each title edit is one undo step, and a refused one is not",
    () =>
      Effect.gen(function* titlesUndo() {
        const two = yield* twoClips;
        const filmUs = two.timeline?.durationUs ?? 0;

        const added = yield* addTitle.handler({
          endUs: Micros.make(Math.min(filmUs, 1_000_000)),
          projectId,
          startUs: Micros.make(0),
          text: "LAAX 2026",
        });

        const [title] = added.project.titles;
        const id = yield* must(title?.id, "the new title");

        const typed = yield* updateTitle.handler({
          projectId,
          style: "TYPEWRITER",
          text: "LAAX\n2026",
          titleId: id,
        });

        const moved = yield* moveTitle.handler({
          endUs: Micros.make(filmUs),
          projectId,
          startUs: Micros.make(filmUs - 600_000),
          titleId: id,
        });

        const refused = yield* moveTitle
          .handler({
            endUs: Micros.make(filmUs + 1),
            projectId,
            startUs: Micros.make(0),
            titleId: id,
          })
          .pipe(Effect.flip);

        expect(refused._tag).toBe("EditRejected");
        expect(typed.project.titles[0]).toMatchObject({
          style: "TYPEWRITER",
          text: "LAAX\n2026",
        });
        expect(moved.history).toEqual({ redo: 0, undo: 5 });

        const removed = yield* removeTitle.handler({ projectId, titleId: id });

        expect(removed.project.titles).toEqual([]);

        const reread = yield* getProject.handler({ projectId });

        expect(reread.project.titles).toEqual([]);

        yield* undo.handler({ projectId });

        const back = yield* undo.handler({ projectId });

        expect(back.project.titles).toEqual(typed.project.titles);

        const first = yield* undo.handler({ projectId });

        expect(first.project.titles).toEqual(added.project.titles);
      }).pipe(Effect.scoped, Effect.provide(host("unset")))
  );
});
