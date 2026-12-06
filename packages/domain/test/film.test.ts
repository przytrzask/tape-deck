import { describe, expect, it } from "@effect/vitest";
import { Effect, Option, Result, Schema } from "effect";

import { createProject, filmLengthUs, setTransition } from "../src/edits.js";
import { filmTimeline } from "../src/film.js";
import { TripId } from "../src/footage.js";
import { Micros, ProjectId } from "../src/ids.js";
import { Transition } from "../src/plan.js";
import { TimelineClipId } from "../src/project.js";
import type { ProjectValue } from "../src/project.js";

const Cut = Schema.Struct({
  inUs: Schema.Int.check(Schema.isBetween({ maximum: 9_000_000, minimum: 0 })),
  lengthUs: Schema.Int.check(
    Schema.isBetween({ maximum: 6_000_000, minimum: 1 })
  ),
  transition: Schema.NullOr(Transition),
});

const Film = {
  cuts: Schema.Array(Cut).check(Schema.isMinLength(1)),
  defaultTransition: Transition,
};

const projectOf = (
  cuts: readonly (typeof Cut.Type)[],
  defaultTransition: typeof Transition.Type
): ProjectValue => ({
  ...createProject({ id: ProjectId.make("film"), name: "Film" }),
  clips: cuts.map((cut, index) => ({
    id: TimelineClipId.make(`clip-${index + 1}`),
    inUs: Micros.make(cut.inUs),
    look: Option.none(),
    outUs: Micros.make(cut.inUs + cut.lengthUs),
    sound: Option.none(),
    source: { file: `clip-${index % 3}.MP4`, trip: TripId.make("LAAX") },
    transitionToNext: Option.fromNullOr(cut.transition),
  })),
  defaultTransition,
});

describe("filmTimeline", () => {
  it.effect.prop(
    "places every clip end to end in timeline order, from 0 to the film's length",
    Film,
    ({ cuts, defaultTransition }) =>
      Effect.sync(() => {
        const project = projectOf(cuts, defaultTransition);
        const timeline = filmTimeline(project);

        expect(timeline.clips.map((clip) => clip.timelineClipId)).toEqual(
          project.clips.map((clip) => clip.id)
        );
        expect(timeline.clips[0]?.startUs).toBe(0);
        expect(timeline.clips.at(-1)?.endUs).toBe(timeline.durationUs);
        expect(timeline.durationUs).toBe(filmLengthUs(project));

        for (const [index, clip] of timeline.clips.entries()) {
          expect(clip.endUs).toBeGreaterThan(clip.startUs);
          expect(clip.startUs).toBe(timeline.clips[index - 1]?.endUs ?? 0);
        }
      })
  );

  it.effect.prop(
    "does not move when a transition changes",
    { ...Film, transition: Transition },
    ({ cuts, defaultTransition, transition }) =>
      Effect.sync(() => {
        const project = projectOf(cuts, defaultTransition);

        const changed = Result.getOrThrow(
          setTransition(project, { transition })
        );

        expect(filmTimeline(changed)).toEqual(filmTimeline(project));
      })
  );
});
