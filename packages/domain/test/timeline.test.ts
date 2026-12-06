import { describe, expect, it } from "@effect/vitest";
import { Effect, Match, Option, Result, Schema } from "effect";

import {
  addClip,
  createProject,
  filmLengthUs,
  lookProblem,
  looksOf,
  moveClip,
  ownLookOf,
  removeClip,
  setClipLook,
  setLook,
  setSettings,
  setTransition,
  snapToFrame,
  splitClip,
  trimClip,
} from "../src/edits.js";
import type { SourceFrames } from "../src/edits.js";
import { planProject } from "../src/film.js";
import { ClipId } from "../src/footage.js";
import { ProjectId } from "../src/ids.js";
import { lookFromSteps } from "../src/look.js";
import { clipRefId } from "../src/project.js";
import type { ProjectValue, TimelineClipValue } from "../src/project.js";

const SOURCES = {
  "laax/a.mp4": { durationUs: 12_345_678, fps: 30 },
  "laax/b.mp4": { durationUs: 4_000_000, fps: 25 },
  "laax/c.mp4": { durationUs: 61_061_000, fps: 30_000 / 1001 },
  "laax/d.mp4": { durationUs: 900_000, fps: 60 },
} satisfies Readonly<Record<string, SourceFrames>>;

const sourceNamed = (id: string): SourceFrames | undefined =>
  Object.entries(SOURCES).find(([name]) => name === id)?.[1];

const SOURCE_IDS = Object.keys(SOURCES);

const sourceOf = (clip: TimelineClipValue): SourceFrames =>
  sourceNamed(clipRefId(clip.source)) ?? { durationUs: 0, fps: 0 };

const Pick = Schema.Int.check(Schema.isBetween({ maximum: 1000, minimum: 0 }));

const Fraction = Schema.Finite.check(
  Schema.isBetween({ maximum: 1.2, minimum: -0.2 })
);

const Step = Schema.Union([
  Schema.TaggedStruct("Add", { at: Pick, source: Pick }),
  Schema.TaggedStruct("Trim", { from: Fraction, pick: Pick, to: Fraction }),
  Schema.TaggedStruct("Split", { at: Fraction, pick: Pick }),
  Schema.TaggedStruct("Move", { pick: Pick, to: Pick }),
  Schema.TaggedStruct("Remove", { pick: Pick }),
  Schema.TaggedStruct("OwnLook", { pick: Pick }),
  Schema.TaggedStruct("Transition", {
    pick: Pick,
    transition: Schema.NullOr(
      Schema.Literals(["CUT", "FADE", "TRACKING_GLITCH", "STATIC"])
    ),
  }),
]);

type StepValue = typeof Step.Type;

const Steps = Schema.Array(Step).check(Schema.isMaxLength(30));

const empty = createProject({ id: ProjectId.make("laax-2026"), name: "LAAX" });

const withLook = Result.getOrThrow(
  setLook(empty, {
    look: lookFromSteps([{ effectId: "vhs-tape" }, { effectId: "camcorder" }]),
  })
);

const clipAt = (project: ProjectValue, pick: number) =>
  project.clips.length === 0
    ? undefined
    : project.clips[pick % project.clips.length];

const orKeep = (
  project: ProjectValue,
  result: Result.Result<ProjectValue, unknown>
) => Result.getOrElse(result, () => project);

const onClip = (
  project: ProjectValue,
  pick: number,
  edit: (clip: TimelineClipValue) => Result.Result<ProjectValue, unknown>
) => {
  const clip = clipAt(project, pick);

  return clip === undefined ? project : orKeep(project, edit(clip));
};

const run = (project: ProjectValue, step: StepValue): ProjectValue =>
  Match.value(step).pipe(
    Match.tagsExhaustive({
      Add: ({ at, source }) => {
        const id = SOURCE_IDS[source % SOURCE_IDS.length] ?? "laax/a.mp4";

        return orKeep(
          project,
          addClip(project, {
            at: at % (project.clips.length + 1),
            clipId: ClipId.make(id),
            durationUs: sourceNamed(id)?.durationUs ?? 1,
          })
        );
      },
      Move: ({ pick, to }) =>
        onClip(project, pick, (clip) =>
          moveClip(project, {
            timelineClipId: clip.id,
            toIndex: to % project.clips.length,
          })
        ),
      OwnLook: ({ pick }) =>
        onClip(project, pick, (clip) =>
          setClipLook(project, {
            look: Option.some(ownLookOf(project)),
            timelineClipId: clip.id,
          })
        ),
      Transition: ({ pick, transition }) =>
        onClip(project, pick, (clip) =>
          setTransition(project, { timelineClipId: clip.id, transition })
        ),
      Remove: ({ pick }) =>
        onClip(project, pick, (clip) =>
          removeClip(project, { timelineClipId: clip.id })
        ),
      Split: ({ at, pick }) =>
        onClip(project, pick, (clip) =>
          splitClip(project, {
            atUs: clip.inUs + at * (clip.outUs - clip.inUs),
            source: sourceOf(clip),
            timelineClipId: clip.id,
          })
        ),
      Trim: ({ from, pick, to }) =>
        onClip(project, pick, (clip) => {
          const { durationUs } = sourceOf(clip);

          return trimClip(project, {
            inUs: Math.min(from, to) * durationUs,
            outUs: Math.max(from, to) * durationUs + 1,
            source: sourceOf(clip),
            timelineClipId: clip.id,
          });
        }),
    })
  );

const runAll = (steps: readonly StepValue[]) => {
  const seen = [withLook];
  let project = withLook;

  for (const step of steps) {
    project = run(project, step);
    seen.push(project);
  }

  return seen;
};

const onFrame = (us: number, source: SourceFrames) =>
  us === source.durationUs || snapToFrame(us, source) === us;

const multiset = (project: ProjectValue) =>
  project.clips
    .map((clip) =>
      JSON.stringify([clip.id, clip.source, clip.inUs, clip.outUs])
    )
    .toSorted();

describe("timeline edits", () => {
  it.effect.prop(
    "keep the film as long as the sum of out − in, with every clip inside its footage",
    { steps: Steps },
    ({ steps }) =>
      Effect.sync(() => {
        for (const project of runAll(steps)) {
          expect(planProject(project).durationUs).toBe(filmLengthUs(project));

          for (const clip of project.clips) {
            const source = sourceOf(clip);

            expect(clip.inUs).toBeGreaterThanOrEqual(0);
            expect(clip.outUs).toBeLessThanOrEqual(source.durationUs);
            expect(clip.outUs).toBeGreaterThan(clip.inUs);
          }

          expect(new Set(project.clips.map((clip) => clip.id)).size).toBe(
            project.clips.length
          );
          expect(
            lookProblem({
              effects: looksOf(project).flatMap((look) => look.effects),
            })
          ).toBeUndefined();
        }
      }),
    { arbitrary: { runs: 200 } }
  );

  it.effect.prop(
    "split a clip into two that last as long as it did, keep its look and sound, and keep its transition on the second part",
    { at: Fraction, pick: Pick, steps: Steps },
    ({ at, pick, steps }) =>
      Effect.sync(() => {
        const project = runAll(steps).at(-1) ?? withLook;
        const clip = clipAt(project, pick);

        if (clip === undefined) {
          return;
        }

        const result = splitClip(project, {
          atUs: clip.inUs + at * (clip.outUs - clip.inUs),
          source: sourceOf(clip),
          timelineClipId: clip.id,
        });

        if (Result.isFailure(result)) {
          expect(result.failure.message).toContain("Fix:");

          return;
        }

        const split = result.success;
        const index = project.clips.indexOf(clip);
        const [first, second] = split.clips.slice(index, index + 2);

        expect(filmLengthUs(split)).toBe(filmLengthUs(project));
        expect(split.clips).toHaveLength(project.clips.length + 1);
        expect(first?.inUs).toBe(clip.inUs);
        expect(second?.outUs).toBe(clip.outUs);
        expect(first?.outUs).toBe(second?.inUs);
        expect(onFrame(first?.outUs ?? -1, sourceOf(clip))).toBe(true);
        expect([first?.sound, second?.sound]).toEqual([clip.sound, clip.sound]);
        expect(first?.transitionToNext).toEqual(Option.none());
        expect(second?.transitionToNext).toEqual(clip.transitionToNext);
        expect(Option.isSome(first?.look ?? Option.none())).toBe(
          Option.isSome(clip.look)
        );
        expect(Option.isSome(second?.look ?? Option.none())).toBe(
          Option.isSome(clip.look)
        );
        expect(project.clips.map((other) => other.id)).not.toContain(first?.id);
        expect(project.clips.map((other) => other.id)).not.toContain(
          second?.id
        );
      }),
    { arbitrary: { runs: 300 } }
  );

  it.effect.prop(
    "move a clip without changing the multiset of clips",
    { pick: Pick, steps: Steps, to: Pick },
    ({ pick, steps, to }) =>
      Effect.sync(() => {
        const project = runAll(steps).at(-1) ?? withLook;
        const clip = clipAt(project, pick);

        if (clip === undefined) {
          return;
        }

        const toIndex = to % project.clips.length;

        const moved = Result.getOrThrow(
          moveClip(project, { timelineClipId: clip.id, toIndex })
        );

        expect(multiset(moved)).toEqual(multiset(project));
        expect(moved.clips[toIndex]).toBe(clip);
        expect(filmLengthUs(moved)).toBe(filmLengthUs(project));
      }),
    { arbitrary: { runs: 300 } }
  );

  it.effect.prop(
    "trim onto source frames, inside the footage and at least one frame long",
    {
      from: Fraction,
      source: Schema.Literals([
        "laax/a.mp4",
        "laax/b.mp4",
        "laax/c.mp4",
        "laax/d.mp4",
      ]),
      to: Fraction,
    },
    ({ from, source, to }) =>
      Effect.sync(() => {
        const frames = sourceNamed(source) ?? { durationUs: 1, fps: 30 };

        const added = Result.getOrThrow(
          addClip(withLook, {
            clipId: ClipId.make(source),
            durationUs: frames.durationUs,
          })
        );

        const [clip] = added.clips;

        if (clip === undefined) {
          return;
        }

        const inUs = Math.min(from, to) * frames.durationUs;
        const outUs = Math.max(from, to) * frames.durationUs + 1;

        const [trimmed] = Result.getOrThrow(
          trimClip(added, {
            inUs,
            outUs,
            source: frames,
            timelineClipId: clip.id,
          })
        ).clips;

        expect(trimmed?.inUs).toBeGreaterThanOrEqual(0);
        expect(trimmed?.outUs).toBeLessThanOrEqual(frames.durationUs);
        expect(onFrame(trimmed?.inUs ?? -1, frames)).toBe(true);
        expect(onFrame(trimmed?.outUs ?? -1, frames)).toBe(true);
        expect(trimmed?.outUs ?? 0).toBeGreaterThan(trimmed?.inUs ?? 0);
      }),
    { arbitrary: { runs: 500 } }
  );

  it("refuses a trim that ends before it starts, and says how to fix it", () => {
    const added = Result.getOrThrow(
      addClip(withLook, {
        clipId: ClipId.make("laax/a.mp4"),
        durationUs: 12_345_678,
      })
    );

    const [clip] = added.clips;

    if (clip === undefined) {
      return;
    }

    const result = trimClip(added, {
      inUs: 2_000_000,
      outUs: 1_000_000,
      source: { durationUs: 12_345_678, fps: 30 },
      timelineClipId: clip.id,
    });

    expect(Result.isFailure(result) && result.failure.message).toContain(
      "Fix:"
    );
  });
});

describe("own looks", () => {
  const added = Result.getOrThrow(
    addClip(withLook, {
      clipId: ClipId.make("laax/a.mp4"),
      durationUs: 12_345_678,
    })
  );

  const clipId = added.clips[0]?.id;

  it("copies the film look with fresh uids, and none returns the clip to the film look", () => {
    if (clipId === undefined) {
      return;
    }

    const own = Result.getOrThrow(
      setClipLook(added, {
        look: Option.some(ownLookOf(added)),
        timelineClipId: clipId,
      })
    );

    const back = Result.getOrThrow(
      setClipLook(own, { look: Option.none(), timelineClipId: clipId })
    );

    expect(
      lookProblem({ effects: looksOf(own).flatMap((look) => look.effects) })
    ).toBeUndefined();
    expect(back.clips[0]?.look).toEqual(Option.none());
  });

  it("refuses a clip look that reuses a uid of the film look", () => {
    if (clipId === undefined) {
      return;
    }

    const result = setClipLook(added, {
      look: Option.some(added.look),
      timelineClipId: clipId,
    });

    expect(Result.isFailure(result)).toBe(true);
  });
});

describe("settings", () => {
  it.effect.prop(
    "change only the fields given",
    {
      aspect: Schema.Literals(["16:9", "4:3", "9:16"]),
      fps: Schema.Literals([25, 30, 60]),
    },
    ({ aspect, fps }) =>
      Effect.sync(() => {
        const changed = setSettings(withLook, { settings: { aspect } });
        const both = setSettings(changed, { settings: { fps } });

        expect(both.settings).toEqual({ ...withLook.settings, aspect, fps });
        expect(both.clips).toBe(withLook.clips);
      })
  );
});
