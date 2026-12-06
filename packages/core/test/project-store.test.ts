import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import {
  EFFECT_IDS,
  EffectId,
  Project,
  ProjectChanged,
  ProjectId,
  createProject,
  effectsIn,
  toggleEffect,
} from "@tape-deck/domain";
import type {
  EditRejected,
  ProjectValue,
  ServerEventValue,
} from "@tape-deck/domain";
import {
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Match,
  Option,
  Path,
  Ref,
  Result,
  Schema,
  Stream,
} from "effect";

import { AgentEdits } from "../src/agents/agent-edits.js";
import { TapeDeckConfig } from "../src/config.js";
import { Events } from "../src/events/events.js";
import {
  HISTORY_LIMIT,
  PROJECT_FILE,
  ProjectStore,
} from "../src/projects/project-store.js";
import type { ProjectStoreError } from "../src/projects/project-store.js";

const id = ProjectId.make("laax-test");

const fresh = createProject({ id, name: "LAAX test" });

const decodeFile = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.toCodecJson(Project))
);

const sameProject = Schema.toEquivalence(Project);

const storeLayer = <Out>(fileSystem: Layer.Layer<Out>) =>
  Layer.unwrap(
    Effect.gen(function* makeStoreLayer() {
      const fs = yield* FileSystem.FileSystem;
      const dataDir = yield* fs.makeTempDirectoryScoped();

      return ProjectStore.layer.pipe(
        Layer.provideMerge(Events.layer),
        Layer.provideMerge(AgentEdits.layer),
        Layer.provideMerge(
          TapeDeckConfig.configLayer({
            assetsDir: Option.none(),
            dataDir,
            footageDir: Option.none(),
            host: "127.0.0.1",
            port: 5177,
          })
        ),
        Layer.provideMerge(fileSystem)
      );
    })
  ).pipe(Layer.provideMerge(NodeServices.layer));

const readSaved = Effect.gen(function* readSavedProject() {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { dataDir } = yield* TapeDeckConfig;

  return yield* fs
    .readFileString(path.join(dataDir, "projects", id, PROJECT_FILE))
    .pipe(Effect.flatMap(decodeFile));
});

const toggle =
  (effectId: typeof EffectId.Type) =>
  (project: ProjectValue): Result.Result<ProjectValue> =>
    Result.succeed(toggleEffect(project, { effectId }));

const HistoryOp = Schema.Union([
  Schema.TaggedStruct("Edit", { effectId: EffectId }),
  Schema.TaggedStruct("Undo", {}),
  Schema.TaggedStruct("Redo", {}),
]);

type HistoryOpValue = typeof HistoryOp.Type;

interface HistoryModel {
  readonly done: readonly ProjectValue[];
  readonly undone: readonly ProjectValue[];
}

const applyOp = (
  store: typeof ProjectStore.Service,
  op: HistoryOpValue
): Effect.Effect<ProjectValue, EditRejected | ProjectStoreError> =>
  Match.value(op).pipe(
    Match.tagsExhaustive({
      Edit: ({ effectId }) => store.update(id, toggle(effectId)),
      Redo: () => store.step(id, "redo"),
      Undo: () => store.step(id, "undo"),
    })
  );

const modelStep = (
  model: HistoryModel,
  op: HistoryOpValue,
  result: Result.Result<ProjectValue, unknown>
): HistoryModel | undefined => {
  const current = model.done.at(-1) ?? fresh;

  return Match.value(op).pipe(
    Match.tagsExhaustive({
      Edit: () =>
        Result.isSuccess(result)
          ? { done: [...model.done, result.success], undone: [] }
          : undefined,
      Redo: () => {
        const back = model.undone.at(-1);

        return back === undefined
          ? undefined
          : { done: [...model.done, back], undone: model.undone.slice(0, -1) };
      },
      Undo: () =>
        model.done.length > 1
          ? {
              done: model.done.slice(0, -1),
              undone: [...model.undone, current],
            }
          : undefined,
    })
  );
};

describe("ProjectStore", () => {
  it.effect.prop(
    "lands every edit sent at once from many fibers, one revision each",
    { toggles: Schema.Array(EffectId).check(Schema.isMaxLength(24)) },
    ({ toggles }) =>
      Effect.gen(function* landsConcurrentEdits() {
        const store = yield* ProjectStore;
        const events = yield* Events;
        const seen = yield* Ref.make<readonly ServerEventValue[]>([]);
        const stream = yield* events.subscribe;

        yield* stream.pipe(
          Stream.runForEach((event) =>
            Ref.update(seen, (all) => [...all, event])
          ),
          Effect.forkScoped
        );

        yield* store.create(fresh);

        yield* Effect.forEach(
          toggles,
          (effectId) => store.update(id, toggle(effectId)),
          { concurrency: "unbounded", discard: true }
        );

        const saved = yield* store.get(id);
        const onDisk = yield* readSaved;

        expect(saved.revision).toBe(toggles.length);
        expect(sameProject(onDisk, saved)).toBe(true);
        expect(
          saved.look.effects.filter((effect) => effect.effectId === "overlay")
            .length
        ).toBe(toggles.filter((effectId) => effectId === "overlay").length);

        for (const effectId of EFFECT_IDS.filter(
          (each) => each !== "overlay"
        )) {
          const times = toggles.filter((each) => each === effectId).length;

          expect(effectsIn(saved.look).has(effectId)).toBe(times % 2 === 1);
        }

        yield* Effect.yieldNow;

        const revisions = (yield* Ref.get(seen))
          .filter(Schema.is(ProjectChanged))
          .map((event) => event.revision);

        expect(revisions).toEqual(
          Array.from({ length: toggles.length + 1 }, (_, index) => index)
        );
      }).pipe(Effect.scoped, Effect.provide(storeLayer(Layer.empty))),
    { arbitrary: { runs: 15 } }
  );

  it.effect("keeps the last saved file whole when a write is killed", () => {
    const stalled = Deferred.makeUnsafe<boolean>();

    const stallingFileSystem = Layer.effect(
      FileSystem.FileSystem,
      Effect.gen(function* stallingFs() {
        const real = yield* FileSystem.FileSystem;
        const stall = yield* Ref.make(false);

        return {
          ...real,
          writeFileString: (file: string, text: string) =>
            Effect.gen(function* writeHalf() {
              if (!(yield* Ref.get(stall))) {
                yield* Ref.set(stall, true);

                return yield* real.writeFileString(file, text);
              }

              yield* real.writeFileString(file, text.slice(0, text.length / 2));
              yield* Deferred.succeed(stalled, true);

              return yield* Effect.never;
            }),
        };
      })
    ).pipe(Layer.provide(NodeServices.layer));

    return Effect.gen(function* keepsFileWhole() {
      const store = yield* ProjectStore;

      yield* store.create(fresh);

      const fiber = yield* store
        .update(id, toggle("vhs-tape"))
        .pipe(Effect.forkChild);

      yield* Deferred.await(stalled);
      yield* Fiber.interrupt(fiber);

      expect(sameProject(yield* readSaved, fresh)).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(storeLayer(stallingFileSystem)));
  });

  it.effect("refuses to create a project twice and says how to fix it", () =>
    Effect.gen(function* refusesDuplicate() {
      const store = yield* ProjectStore;

      yield* store.create(fresh);

      const failure = yield* Effect.flip(store.create(fresh));

      expect(failure._tag).toBe("ProjectExists");
      expect(failure.message).toContain("Fix:");
    }).pipe(Effect.scoped, Effect.provide(storeLayer(Layer.empty)))
  );

  it.effect("answers ProjectNotFound for an id with no project", () =>
    Effect.gen(function* answersNotFound() {
      const store = yield* ProjectStore;
      const failure = yield* Effect.flip(store.get("nope"));

      expect(failure._tag).toBe("ProjectNotFound");
      expect(failure.message).toContain("listProjects");
    }).pipe(Effect.scoped, Effect.provide(storeLayer(Layer.empty)))
  );

  it.effect(
    "saves nothing and keeps the revision when an edit is refused",
    () =>
      Effect.gen(function* keepsRefusedEdit() {
        const store = yield* ProjectStore;

        yield* store.create(fresh);

        const failure = yield* Effect.flip(
          store.update(id, () => Result.fail("refused" as const))
        );

        expect(failure).toBe("refused");
        expect((yield* store.get(id)).revision).toBe(0);
      }).pipe(Effect.scoped, Effect.provide(storeLayer(Layer.empty)))
  );

  it.effect.prop(
    "undo and redo walk the edit history like a stack of states",
    { ops: Schema.Array(HistoryOp).check(Schema.isMaxLength(30)) },
    ({ ops }) =>
      Effect.gen(function* walksHistory() {
        const store = yield* ProjectStore;
        let model: HistoryModel = { done: [fresh], undone: [] };

        yield* store.create(fresh);

        for (const op of ops) {
          const before = yield* store.get(id);
          const result = yield* Effect.result(applyOp(store, op));
          const next = modelStep(model, op, result);

          expect(Result.isSuccess(result)).toBe(next !== undefined);
          model = next ?? model;

          const after = yield* store.get(id);

          expect(after.look).toEqual((model.done.at(-1) ?? fresh).look);
          expect(after.revision).toBe(
            before.revision + (Result.isSuccess(result) ? 1 : 0)
          );
          expect(yield* store.history(id)).toEqual({
            redo: model.undone.length,
            undo: model.done.length - 1,
          });
        }
      }).pipe(Effect.scoped, Effect.provide(storeLayer(Layer.empty))),
    { arbitrary: { runs: 30 } }
  );

  it.effect("keeps the last 100 edits and refuses an undo past them", () =>
    Effect.gen(function* boundsHistory() {
      const store = yield* ProjectStore;

      yield* store.create(fresh);

      for (let index = 0; index < HISTORY_LIMIT + 5; index += 1) {
        yield* store.update(id, toggle("vhs-tape"));
      }

      for (let index = 0; index < HISTORY_LIMIT; index += 1) {
        yield* store.step(id, "undo");
      }

      const failure = yield* Effect.flip(store.step(id, "undo"));
      const saved = yield* store.get(id);

      expect(failure.message).toContain("Fix:");
      expect(saved.revision).toBe(2 * HISTORY_LIMIT + 5);
      expect(effectsIn(saved.look).has("vhs-tape")).toBe(true);
      expect(yield* store.history(id)).toEqual({
        redo: HISTORY_LIMIT,
        undo: 0,
      });
    }).pipe(Effect.scoped, Effect.provide(storeLayer(Layer.empty)))
  );
});
