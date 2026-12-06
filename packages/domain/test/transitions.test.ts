import { describe, expect, it } from "@effect/vitest";
import { Effect, Option, Result, Schema } from "effect";

import { musicTitle } from "../src/assets.js";
import { createProject, setMusic, setTransition } from "../src/edits.js";
import { AssetId, ProjectId } from "../src/ids.js";
import { lookFromSteps } from "../src/look.js";
import {
  FADE_SIDE_US,
  Transition,
  planFilm,
  segmentsAt,
  transitionAt,
  transitionSides,
} from "../src/plan.js";
import type { FilmPlan, PlanClip } from "../src/plan.js";
import { TimelineClipId } from "../src/project.js";

const Cut = Schema.Struct({
  inUs: Schema.Int.check(Schema.isBetween({ maximum: 5_000_000, minimum: 0 })),
  lengthUs: Schema.Int.check(
    Schema.isBetween({ maximum: 4_000_000, minimum: 1 })
  ),
  transition: Schema.NullOr(Transition),
});

const Cuts = Schema.Array(Cut).check(Schema.isMinLength(1));

const Fps = Schema.Literals([25, 30, 60]);

const filmLook = lookFromSteps([{ effectId: "vhs-tape" }]);

const toClips = (cuts: typeof Cuts.Type): readonly PlanClip[] =>
  cuts.map((cut, index) => ({
    id: `clip-${index}`,
    inUs: cut.inUs,
    look: Option.none(),
    outUs: cut.inUs + cut.lengthUs,
    source: `trip/file-${index % 3}.mp4`,
    transitionToNext: Option.fromNullOr(cut.transition),
  }));

const planOf = (
  cuts: typeof Cuts.Type,
  fps: number,
  defaultTransition: typeof Transition.Type
) =>
  planFilm({
    aspect: "16:9",
    clips: toClips(cuts),
    defaultTransition,
    fps,
    framing: "fill",
    look: filmLook,
  });

const lengthOf = (segment: FilmPlan["segments"][number]) =>
  segment.endUs - segment.startUs;

const Film = {
  cuts: Cuts,
  defaultTransition: Transition,
  fps: Fps,
};

describe("tape transitions in the film plan", () => {
  it.effect.prop(
    "never change the film's length or move a cut",
    Film,
    ({ cuts, defaultTransition, fps }) =>
      Effect.sync(() => {
        const withTransitions = planOf(cuts, fps, defaultTransition);

        const withCuts = planOf(
          cuts.map((cut) => ({ ...cut, transition: null })),
          fps,
          "CUT"
        );

        expect(withTransitions.durationUs).toBe(
          cuts.reduce((sum, cut) => sum + cut.lengthUs, 0)
        );
        expect(
          withTransitions.segments.map((segment) => [
            segment.startUs,
            segment.endUs,
            segment.inUs,
          ])
        ).toEqual(
          withCuts.segments.map((segment) => [
            segment.startUs,
            segment.endUs,
            segment.inUs,
          ])
        );
      }),
    { arbitrary: { runs: 300 } }
  );

  it.effect.prop(
    "keep every window inside the two clips at its cut, and never overlap the next window",
    Film,
    ({ cuts, defaultTransition, fps }) =>
      Effect.sync(() => {
        const { segments } = planOf(cuts, fps, defaultTransition);

        for (const [index, segment] of segments.entries()) {
          const before = segments[index - 1];
          const after = segments[index + 1];
          const { afterUs, beforeUs, kind } = segment.transitionIn;

          const asked =
            before === undefined
              ? "CUT"
              : (cuts[index - 1]?.transition ?? defaultTransition);

          expect(kind).toBe(
            before === undefined ||
              transitionSides(asked, fps).beforeUs === 0 ||
              Math.floor(lengthOf(before) / 2) +
                Math.floor(lengthOf(segment) / 2) ===
                0
              ? "CUT"
              : asked
          );
          expect(beforeUs).toBeGreaterThanOrEqual(0);
          expect(afterUs).toBeGreaterThanOrEqual(0);
          expect(beforeUs).toBeLessThanOrEqual(
            before === undefined ? 0 : lengthOf(before) / 2
          );
          expect(afterUs).toBeLessThanOrEqual(lengthOf(segment) / 2);
          expect(
            afterUs + (after?.transitionIn.beforeUs ?? 0)
          ).toBeLessThanOrEqual(lengthOf(segment));
        }
      }),
    { arbitrary: { runs: 300 } }
  );

  it.effect.prop(
    "answer the playing clip first and the other clip of a transition held at its own end",
    {
      ...Film,
      at: Schema.Finite.check(Schema.isBetween({ maximum: 1, minimum: 0 })),
    },
    ({ at, cuts, defaultTransition, fps }) =>
      Effect.sync(() => {
        const plan = planOf(cuts, fps, defaultTransition);

        const tUs = Math.min(
          plan.durationUs - 1,
          Math.floor(at * plan.durationUs)
        );

        const active = segmentsAt(plan, tUs);
        const transition = transitionAt(plan, tUs);
        const [playing, other] = active;

        expect(playing?.atUs).toBe(tUs);
        expect(tUs).toBeGreaterThanOrEqual(playing?.segment.startUs ?? 0);
        expect(tUs).toBeLessThan(playing?.segment.endUs ?? 0);
        expect(active).toHaveLength(transition === undefined ? 1 : 2);

        if (transition !== undefined && other !== undefined) {
          expect(transition.progress).toBeGreaterThanOrEqual(0);
          expect(transition.progress).toBeLessThan(1);
          expect(transition.cutUs).toBe(transition.to.startUs);
          expect([transition.from.index, transition.to.index]).toContain(
            playing?.segment.index
          );
          expect([transition.from.index, transition.to.index]).toContain(
            other.segment.index
          );
          expect(other.atUs).toBeGreaterThanOrEqual(other.segment.startUs);
          expect(other.atUs).toBeLessThan(other.segment.endUs);
          expect(other.sourceUs).toBeGreaterThanOrEqual(other.segment.inUs);
          expect(other.sourceUs).toBeLessThan(
            other.segment.inUs + lengthOf(other.segment)
          );
          expect(other.atUs).toBe(
            other.segment === transition.to
              ? transition.to.startUs
              : transition.from.endUs - 1
          );
        }
      }),
    { arbitrary: { runs: 500 } }
  );

  it("runs a fade from half a second before the cut to half a second after it", () => {
    const plan = planOf(
      [
        { inUs: 0, lengthUs: 3_000_000, transition: "FADE" },
        { inUs: 0, lengthUs: 3_000_000, transition: null },
      ],
      30,
      "CUT"
    );

    expect(transitionAt(plan, 3_000_000 - FADE_SIDE_US - 1)).toBeUndefined();
    expect(transitionAt(plan, 3_000_000 - FADE_SIDE_US)?.progress).toBe(0);
    expect(transitionAt(plan, 3_000_000)?.progress).toBe(0.5);
    expect(transitionAt(plan, 3_000_000 + FADE_SIDE_US)).toBeUndefined();
  });

  it("gives STATIC four frames of the film's frame rate", () => {
    for (const fps of [25, 30, 60]) {
      const sides = transitionSides("STATIC", fps);

      expect(sides.beforeUs + sides.afterUs).toBe(
        2 * Math.round(2_000_000 / fps)
      );
    }
  });
});

const project = createProject({ id: ProjectId.make("laax"), name: "LAAX" });

describe("setTransition and setMusic", () => {
  it.effect.prop(
    "set the film default without a clip and refuse to clear it",
    { transition: Schema.NullOr(Transition) },
    ({ transition }) =>
      Effect.sync(() => {
        const result = setTransition(project, { transition });

        if (transition === null) {
          expect(Result.isFailure(result)).toBe(true);
        } else {
          expect(
            result.pipe(Result.map((next) => next.defaultTransition))
          ).toEqual(Result.succeed(transition));
        }
      })
  );

  it("refuses a clip that is not on the timeline, with a fix", () => {
    const result = setTransition(project, {
      timelineClipId: TimelineClipId.make("clip-9"),
      transition: "FADE",
    });

    expect(Result.isFailure(result)).toBe(true);
    expect(Result.isFailure(result) && result.failure.message).toContain(
      "Fix:"
    );
  });

  it.effect.prop(
    "keep the music's level when only the track changes, and refuse levels above 2",
    {
      first: Schema.Finite.check(Schema.isBetween({ maximum: 2, minimum: 0 })),
      wrong: Schema.Finite.check(
        Schema.isBetween({ maximum: 100, minimum: 2.0001 })
      ),
    },
    ({ first, wrong }) =>
      Effect.sync(() => {
        const reborn = AssetId.make("EZCO-ElleAzar/08_ElleAzar_Reborn.wav");
        const mess = AssetId.make("EZCO-ElleAzar/02_ElleAzar_Mess.wav");

        const chosen = Result.flatMap(
          setMusic(project, { assetId: reborn, gain: first }),
          (next) => setMusic(next, { assetId: mess })
        );

        expect(chosen.pipe(Result.map((next) => next.music))).toEqual(
          Result.succeed(Option.some({ assetId: mess, gain: first }))
        );
        expect(
          Result.isFailure(setMusic(project, { assetId: mess, gain: wrong }))
        ).toBe(true);
        expect(
          chosen.pipe(
            Result.flatMap((next) => setMusic(next, { assetId: null })),
            Result.map((next) => next.music)
          )
        ).toEqual(Result.succeed(Option.none()));
      })
  );

  it("names ElleAzar tracks the way the user reads them", () => {
    expect(
      musicTitle("EZCO-ElleAzar/08_ElleAzar_Reborn_Instrumental.wav")
    ).toBe("ElleAzar · Reborn (instrumental)");
    expect(musicTitle("EZCO-ElleAzar/07_ElleAzar_GetYourHopesUp.wav")).toBe(
      "ElleAzar · Get Your Hopes Up"
    );
    expect(musicTitle("Music/holiday.mp3")).toBe("holiday");
  });
});
