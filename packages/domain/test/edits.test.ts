import { describe, expect, it } from "@effect/vitest";
import { Effect, Match, Option, Result, Schema } from "effect";

import {
  addClip,
  applyPreset,
  createProject,
  effectsIn,
  lookProblem,
  moveInstance,
  nextUid,
  removeClip,
  removeInstance,
  setEffectParam,
  setLook,
  slugOf,
  toggleEffect,
} from "../src/edits.js";
import { EFFECT_PARAMS, EffectId } from "../src/effects.js";
import { ClipId } from "../src/footage.js";
import { ProjectId } from "../src/ids.js";
import { PresetName } from "../src/presets.js";
import { Project } from "../src/project.js";
import type { ProjectValue } from "../src/project.js";

const Step = Schema.Union([
  Schema.TaggedStruct("Toggle", { effectId: EffectId }),
  Schema.TaggedStruct("Preset", { preset: PresetName }),
  Schema.TaggedStruct("Drop", { pick: Schema.Int }),
  Schema.TaggedStruct("Move", { pick: Schema.Int, to: Schema.Int }),
  Schema.TaggedStruct("Add", {
    at: Schema.Int,
    clip: ClipId,
    lengthUs: Schema.Int.check(Schema.isBetween({ maximum: 9e8, minimum: 1 })),
  }),
]);

type StepValue = typeof Step.Type;

const empty = createProject({ id: ProjectId.make("laax-2026"), name: "LAAX" });

const pickUid = (project: ProjectValue, pick: number) => {
  const { effects } = project.look;

  return effects.length === 0
    ? 0
    : (effects[Math.abs(pick) % effects.length]?.uid ?? 0);
};

const orKeep = (
  project: ProjectValue,
  result: Result.Result<ProjectValue, unknown>
) => Result.getOrElse(result, () => project);

const run = (project: ProjectValue, step: StepValue): ProjectValue =>
  Match.value(step).pipe(
    Match.tagsExhaustive({
      Add: ({ at, clip, lengthUs }) =>
        orKeep(
          project,
          addClip(project, {
            at: Math.abs(at) % (project.clips.length + 1),
            clipId: clip,
            durationUs: lengthUs,
          })
        ),
      Drop: ({ pick }) =>
        orKeep(
          project,
          setLook(project, {
            look: removeInstance(project.look, pickUid(project, pick)),
          })
        ),
      Move: ({ pick, to }) =>
        orKeep(
          project,
          setLook(project, {
            look: moveInstance(project.look, pickUid(project, pick), to),
          })
        ),
      Preset: ({ preset }) => applyPreset(project, { preset }),
      Toggle: ({ effectId }) => toggleEffect(project, { effectId }),
    })
  );

const build = (steps: readonly StepValue[]) => {
  let project = empty;

  for (const step of steps) {
    project = run(project, step);
  }

  return project;
};

const uids = (project: ProjectValue) =>
  project.look.effects.map((effect) => effect.uid);

const sameProject = Schema.toEquivalence(Project);

const NonOverlay = EffectId.check(
  Schema.makeFilter((id: string) => id !== "overlay")
);

describe("toggleEffect", () => {
  it.effect.prop(
    "twice leaves the look as it was for an effect that is not in it",
    { effectId: NonOverlay, steps: Schema.Array(Step) },
    ({ effectId, steps }) =>
      Effect.sync(() => {
        const made = build(steps);

        const start = effectsIn(made.look).has(effectId)
          ? toggleEffect(made, { effectId })
          : made;

        const twice = toggleEffect(toggleEffect(start, { effectId }), {
          effectId,
        });

        expect(sameProject(twice, start)).toBe(true);
      }),
    { arbitrary: { runs: 200 } }
  );

  it.effect.prop(
    "removes every copy of an effect that is in the look",
    { effectId: NonOverlay, steps: Schema.Array(Step) },
    ({ effectId, steps }) =>
      Effect.sync(() => {
        const project = build(steps);

        if (effectsIn(project.look).has(effectId)) {
          const after = toggleEffect(project, { effectId });

          expect(effectsIn(after.look).has(effectId)).toBe(false);
          expect(after.look.effects).toEqual(
            project.look.effects.filter(
              (effect) => effect.effectId !== effectId
            )
          );
        }
      }),
    { arbitrary: { runs: 200 } }
  );

  it.effect.prop(
    "OVERLAY LAYER always adds one more layer at the end",
    { steps: Schema.Array(Step) },
    ({ steps }) =>
      Effect.sync(() => {
        const project = build(steps);
        const after = toggleEffect(project, { effectId: "overlay" });

        expect(after.look.effects.length).toBe(project.look.effects.length + 1);
        expect(after.look.effects.at(-1)?.effectId).toBe("overlay");
      }),
    { arbitrary: { runs: 200 } }
  );

  it.effect.prop(
    "keeps every effect uid in the project unique and never reuses the next one",
    { steps: Schema.Array(Step) },
    ({ steps }) =>
      Effect.sync(() => {
        for (let count = 0; count <= steps.length; count += 1) {
          const project = build(steps.slice(0, count));
          const all = uids(project);
          const next = nextUid(project);

          expect(new Set(all).size).toBe(all.length);
          expect(all.every((uid) => uid < next)).toBe(true);
          expect(lookProblem(project.look)).toBeUndefined();
        }
      }),
    { arbitrary: { runs: 200 } }
  );
});

describe("setLook", () => {
  it("refuses a look that uses one uid twice, and names it", () => {
    const { look } = applyPreset(empty, { preset: "CAMCORDER '94" });
    const [first] = look.effects;

    expect(first).toBeDefined();

    const doubled = { effects: [...look.effects, ...look.effects.slice(0, 1)] };
    const result = setLook(empty, { look: doubled });

    expect(Result.isFailure(result)).toBe(true);
    expect(
      String(Result.isFailure(result) && result.failure.message)
    ).toContain(`uid ${first?.uid}`);
  });

  it.effect.prop(
    "accepts every param at the ends of its range and refuses one step past them",
    { effectId: EffectId },
    ({ effectId }) =>
      Effect.sync(() => {
        const project = toggleEffect(empty, { effectId });
        const uid = project.look.effects[0]?.uid ?? 0;

        for (const param of EFFECT_PARAMS[effectId]) {
          const [low, high, past] =
            param.type === "select"
              ? [0, param.options.length - 1, param.options.length]
              : [param.min, param.max, param.max + param.step];

          for (const value of [low, high]) {
            expect(
              Result.isSuccess(
                setEffectParam(project, { key: param.key, uid, value })
              )
            ).toBe(true);
          }

          expect(
            Result.isFailure(
              setEffectParam(project, { key: param.key, uid, value: past })
            )
          ).toBe(true);
        }
      })
  );

  it("fills missing params with their defaults", () => {
    const project = toggleEffect(empty, { effectId: "crt" });
    const [crt] = project.look.effects;
    const look = { effects: crt === undefined ? [] : [{ ...crt, params: {} }] };
    const saved = Result.getOrThrow(setLook(project, { look }));

    expect(saved.look.effects[0]?.params).toEqual(crt?.params);
  });
});

describe("clips", () => {
  it.effect.prop(
    "addClip puts the clip at `at` at full length and removeClip takes exactly it off",
    { steps: Schema.Array(Step), clip: ClipId, pick: Schema.Int },
    ({ clip, pick, steps }) =>
      Effect.sync(() => {
        const project = build(steps);
        const at = Math.abs(pick) % (project.clips.length + 1);

        const added = Result.getOrThrow(
          addClip(project, { at, clipId: clip, durationUs: 5_000_000 })
        );

        const placed = added.clips[at];

        expect(added.clips.length).toBe(project.clips.length + 1);
        expect(placed?.outUs).toBe(5_000_000);
        expect(`${placed?.source.trip}/${placed?.source.file}`).toBe(clip);
        expect(new Set(added.clips.map((c) => c.id)).size).toBe(
          added.clips.length
        );

        if (placed !== undefined) {
          const removed = Result.getOrThrow(
            removeClip(added, { timelineClipId: placed.id })
          );

          expect(sameProject(removed, project)).toBe(true);
        }
      }),
    { arbitrary: { runs: 100 } }
  );

  it("refuses an index past the end of the timeline", () => {
    const result = addClip(empty, {
      at: 1,
      clipId: ClipId.make("LAAX/a.mp4"),
      durationUs: 1,
    });

    expect(Result.isFailure(result)).toBe(true);
  });
});

describe("slugOf", () => {
  it.effect.prop(
    "always makes a valid project id",
    { name: Schema.String },
    ({ name }) =>
      Effect.sync(() => {
        expect(Schema.is(ProjectId)(slugOf(name))).toBe(true);
      })
  );

  it("turns a film name into a readable id", () => {
    expect(slugOf("LAAX test")).toBe("laax-test");
    expect(slugOf("  Zürich '26 ")).toBe("zurich-26");
  });
});

describe("a new project", () => {
  it("has the PRD defaults and no clips", () => {
    expect(empty.settings).toEqual({
      aspect: "16:9",
      fps: 30,
      framing: "fill",
      resolution: "1080p",
    });
    expect(empty.music).toEqual(Option.none());
    expect(Schema.is(Project)(empty)).toBe(true);
  });
});
