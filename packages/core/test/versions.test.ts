import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import {
  EffectId,
  Project,
  ProjectId,
  VersionId,
  VersionsChanged,
  createProject,
  toggleEffect,
} from "@tape-deck/domain";
import type { ProjectValue, ServerEventValue } from "@tape-deck/domain";
import {
  Effect,
  FileSystem,
  Layer,
  Match,
  Option,
  Ref,
  Result,
  Schema,
  Stream,
} from "effect";

import { TapeDeckConfig } from "../src/config.js";
import { Events } from "../src/events/events.js";
import {
  listVersions,
  restoreVersion,
  saveVersion,
} from "../src/handlers/versions.js";
import { ProjectStore } from "../src/projects/project-store.js";
import { Versions, restoredLabel } from "../src/projects/versions.js";
import { CoreServices } from "../src/services.js";

const host = Layer.unwrap(
  Effect.gen(function* makeHost() {
    const fs = yield* FileSystem.FileSystem;
    const dataDir = yield* fs.makeTempDirectoryScoped();

    return CoreServices.pipe(
      Layer.provideMerge(
        TapeDeckConfig.configLayer({
          assetsDir: Option.none(),
          dataDir,
          footageDir: Option.none(),
          host: "127.0.0.1",
          port: 5177,
        })
      )
    );
  })
).pipe(Layer.provideMerge(NodeServices.layer));

const projectId = ProjectId.make("laax-test");

const sameContent = (a: ProjectValue, b: ProjectValue) =>
  Schema.toEquivalence(Project)(
    { ...a, revision: b.revision },
    { ...b, revision: b.revision }
  );

const Step = Schema.Union([
  Schema.TaggedStruct("Toggle", { effectId: EffectId }),
  Schema.TaggedStruct("Save", {
    label: Schema.String.check(Schema.isPattern(/^[a-z][a-z ]{0,20}$/u)),
  }),
  Schema.TaggedStruct("Restore", {
    pick: Schema.Int.check(Schema.isBetween({ maximum: 50, minimum: 0 })),
  }),
]);

interface SavedState {
  readonly label: string;
  readonly project: ProjectValue;
}

const runStep = (step: typeof Step.Type, saved: SavedState[]) =>
  Effect.gen(function* runModelStep() {
    const store = yield* ProjectStore;
    const before = yield* store.get(projectId);

    yield* Match.value(step).pipe(
      Match.tagsExhaustive({
        Restore: ({ pick }) =>
          Effect.gen(function* restoreStep() {
            const versions = yield* listVersions.handler({ projectId });
            const target = versions[pick % Math.max(1, versions.length)];

            if (target === undefined) {
              return;
            }

            const wanted = saved[target.number - 1];

            const snapshot = yield* restoreVersion.handler({
              projectId,
              versionId: target.id,
            });

            expect(wanted).toBeDefined();
            expect(
              wanted !== undefined &&
                sameContent(snapshot.project, wanted.project)
            ).toBe(true);
            expect(snapshot.project.revision).toBe(before.revision + 1);
            expect(snapshot.history.undo).toBeGreaterThan(0);

            saved.push({ label: restoredLabel(target), project: before });
          }),
        Save: ({ label }) =>
          Effect.gen(function* saveStep() {
            const trimmed = label.trim();

            const summary = yield* saveVersion.handler({
              label: trimmed,
              projectId,
            });

            expect(summary.label).toBe(trimmed);
            expect(summary.number).toBe(saved.length + 1);

            saved.push({ label: trimmed, project: before });
          }),
        Toggle: ({ effectId }) =>
          store
            .update(projectId, (project) =>
              Result.succeed(toggleEffect(project, { effectId }))
            )
            .pipe(Effect.asVoid),
      })
    );
  });

const started = Effect.gen(function* startProject() {
  const store = yield* ProjectStore;

  return yield* store.create(
    createProject({ id: projectId, name: "LAAX test" })
  );
});

describe("versions", () => {
  it.effect.prop(
    "list newest first with consecutive numbers, and every restore keeps the state it replaces",
    { steps: Schema.Array(Step).check(Schema.isMaxLength(14)) },
    ({ steps }) =>
      Effect.gen(function* followsTheModel() {
        const saved: SavedState[] = [];

        yield* started;

        for (const step of steps) {
          yield* runStep(step, saved);
        }

        const versions = yield* listVersions.handler({ projectId });

        expect(versions.map((version) => version.number)).toEqual(
          saved.map((_, index) => saved.length - index)
        );
        expect(versions.map((version) => version.label)).toEqual(
          saved.map((entry) => entry.label).toReversed()
        );
        expect(new Set(versions.map((version) => version.id)).size).toBe(
          versions.length
        );

        const versionsService = yield* Versions;

        for (const version of versions) {
          const stored = yield* versionsService.get(projectId, version.id);
          const expected = saved[version.number - 1];

          expect(expected).toBeDefined();

          if (expected !== undefined) {
            expect(sameContent(stored.project, expected.project)).toBe(true);
          }
        }
      }).pipe(Effect.scoped, Effect.provide(host))
  );

  it.effect(
    "undo takes a restore back, and the replaced state stays listed",
    () =>
      Effect.gen(function* undoesRestore() {
        const store = yield* ProjectStore;

        yield* started;

        const first = yield* saveVersion.handler({
          label: "agent: first cut",
          projectId,
        });

        const tweaked = yield* store.update(projectId, (project) =>
          Result.succeed(toggleEffect(project, { effectId: "crt" }))
        );

        const restored = yield* restoreVersion.handler({
          projectId,
          versionId: first.id,
        });

        expect(restored.project.look.effects).toEqual([]);

        const versions = yield* listVersions.handler({ projectId });

        expect(versions.map((version) => version.label)).toEqual([
          "before restoring 0001 · agent: first cut",
          "agent: first cut",
        ]);

        const back = yield* store.step(projectId, "undo");

        expect(sameContent(back, tweaked)).toBe(true);
      }).pipe(Effect.scoped, Effect.provide(host))
  );

  it.effect("a restore of a version with the longest label still lists", () =>
    Effect.gen(function* keepsLabelsInBounds() {
      yield* started;

      const longest = yield* saveVersion.handler({
        label: "a".repeat(120),
        projectId,
      });

      yield* restoreVersion.handler({ projectId, versionId: longest.id });

      const [replaced] = yield* listVersions.handler({ projectId });

      expect(replaced?.label).toHaveLength(120);
      expect(replaced?.label).toMatch(/^before restoring 0001 · a+$/u);
    }).pipe(Effect.scoped, Effect.provide(host))
  );

  it.effect("announce every saved version on /events", () =>
    Effect.gen(function* announcesVersions() {
      const events = yield* Events;
      const seen = yield* Ref.make<readonly ServerEventValue[]>([]);
      const stream = yield* events.subscribe;

      yield* stream.pipe(
        Stream.runForEach((event) =>
          Ref.update(seen, (all) => [...all, event])
        ),
        Effect.forkScoped
      );

      yield* started;
      yield* saveVersion.handler({ label: "one", projectId });
      yield* saveVersion.handler({ label: "two", projectId });
      yield* Effect.yieldNow;

      expect(
        (yield* Ref.get(seen)).filter(Schema.is(VersionsChanged))
      ).toHaveLength(2);
    }).pipe(Effect.scoped, Effect.provide(host))
  );

  it.effect("refuse an unknown version with the way to find one", () =>
    Effect.gen(function* refusesUnknownVersion() {
      yield* started;

      const failure = yield* Effect.flip(
        restoreVersion.handler({
          projectId,
          versionId: VersionId.make("0042-missing"),
        })
      );

      expect(failure._tag).toBe("VersionNotFound");
      expect(failure.message).toMatch(/Fix: call listVersions/u);
    }).pipe(Effect.scoped, Effect.provide(host))
  );
});
