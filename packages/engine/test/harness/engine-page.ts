import { frameTimeUs, lookFromSteps, planFilm } from "@tape-deck/domain";
import type { LookStep, TransitionValue } from "@tape-deck/domain";
import { Option } from "effect";

import { createEngine } from "../../src/engine.ts";
import { createTestFrames } from "../../src/frames.ts";
import {
  FIXTURE,
  GOLDEN_CASES,
  TRANSITION_CASES,
  TRANSITION_FIXTURE,
} from "../support/cases.ts";
import { readCanvas } from "./read-canvas.ts";

export interface RenderSpec {
  readonly frames: readonly number[];
  readonly steps: readonly LookStep[];
}

const fixturePlan = (steps: readonly LookStep[]) =>
  planFilm(
    {
      clips: [
        {
          id: "fixture",
          inUs: 0,
          look: Option.none(),
          outUs: frameTimeUs(FIXTURE.fps, FIXTURE.lengthFrames),
          source: "fixture/clip.mp4",
        },
      ],
      fps: FIXTURE.fps,
      aspect: "16:9",
      framing: "fill",
      look: lookFromSteps(steps),
    },
    () => ({ wallStartUs: Option.some(FIXTURE.wallStartUs) })
  );

export interface TransitionSpec {
  readonly progress: readonly number[];
  readonly secondSteps?: readonly LookStep[];
  readonly steps: readonly LookStep[];
  readonly transition: TransitionValue;
}

const transitionPlan = (spec: TransitionSpec) => {
  const look = lookFromSteps(spec.steps);

  return planFilm(
    {
      aspect: "16:9",
      clips: [
        {
          id: "first",
          inUs: 0,
          look: Option.none(),
          outUs: frameTimeUs(FIXTURE.fps, TRANSITION_FIXTURE.cutFrame),
          source: "fixture/clip.mp4",
          transitionToNext: Option.some(spec.transition),
        },
        {
          id: "second",
          inUs: frameTimeUs(FIXTURE.fps, TRANSITION_FIXTURE.secondInFrame),
          look:
            spec.secondSteps === undefined
              ? Option.none()
              : Option.some(lookFromSteps(spec.secondSteps, 100)),
          outUs: frameTimeUs(FIXTURE.fps, FIXTURE.lengthFrames),
          source: "fixture/clip.mp4",
        },
      ],
      fps: FIXTURE.fps,
      framing: "fill",
      look,
    },
    () => ({ wallStartUs: Option.some(FIXTURE.wallStartUs) })
  );
};

const shoot = (plan: ReturnType<typeof planFilm>, times: readonly number[]) => {
  const canvas = new OffscreenCanvas(FIXTURE.width, FIXTURE.height);
  const engine = createEngine(canvas);

  const frames = createTestFrames({
    fps: FIXTURE.fps,
    height: FIXTURE.sourceHeight,
    width: FIXTURE.sourceWidth,
  });

  engine.resize(FIXTURE.width, FIXTURE.height);
  engine.setPlan(plan);

  const shots = times.map((tUs) => {
    engine.renderAt(tUs, frames);

    return readCanvas(canvas);
  });

  engine.dispose();

  return shots;
};

const render = (spec: RenderSpec) =>
  shoot(
    fixturePlan(spec.steps),
    spec.frames.map((frame) => frameTimeUs(FIXTURE.fps, frame))
  );

const renderTransition = (spec: TransitionSpec) => {
  const plan = transitionPlan(spec);
  const [, cut] = plan.segments;

  if (cut === undefined) {
    return [];
  }

  const { afterUs, beforeUs } = cut.transitionIn;
  const startUs = cut.startUs - beforeUs;

  return shoot(
    plan,
    spec.progress.map((progress) =>
      Math.round(startUs + progress * (beforeUs + afterUs))
    )
  );
};

Object.assign(globalThis, {
  tapeDeckEngine: {
    cases: () => GOLDEN_CASES,
    render,
    renderTransition,
    transitionCases: () => TRANSITION_CASES,
  },
});
