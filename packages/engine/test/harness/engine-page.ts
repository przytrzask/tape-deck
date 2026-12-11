import {
  Micros,
  TitleId,
  frameTimeUs,
  lookFromSteps,
  planFilm,
} from "@tape-deck/domain";
import type { LookStep, TitleValue, TransitionValue } from "@tape-deck/domain";
import { Option } from "effect";

import { createEngine } from "../../src/engine.ts";
import { createTestFrames } from "../../src/frames.ts";
import { loadTitleFonts } from "../../src/titles/fonts.ts";
import {
  FIXTURE,
  GOLDEN_CASES,
  TITLE_CASES,
  TITLE_FIXTURE,
  TRANSITION_CASES,
  TRANSITION_FIXTURE,
} from "../support/cases.ts";
import { readCanvas } from "./read-canvas.ts";

export interface RenderSpec {
  readonly cutFrame?: number;
  readonly frames: readonly number[];
  readonly steps: readonly LookStep[];
}

const fixtureClip = (id: string, fromFrame: number, toFrame: number) => ({
  id,
  inUs: frameTimeUs(FIXTURE.fps, fromFrame),
  look: Option.none(),
  outUs: frameTimeUs(FIXTURE.fps, toFrame),
  source: "fixture/clip.mp4",
});

const fixtureClips = (cutFrame: number | undefined) =>
  cutFrame === undefined
    ? [fixtureClip("fixture", 0, FIXTURE.lengthFrames)]
    : [
        fixtureClip("first", 0, cutFrame),
        fixtureClip("second", cutFrame, FIXTURE.lengthFrames),
      ];

const fixturePlan = (
  steps: readonly LookStep[],
  titles: readonly TitleValue[] = [],
  cutFrame?: number
) =>
  planFilm(
    {
      clips: fixtureClips(cutFrame),
      fps: FIXTURE.fps,
      aspect: "16:9",
      framing: "fill",
      look: lookFromSteps(steps),
      titles,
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
    fixturePlan(spec.steps, [], spec.cutFrame),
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

export interface TitleSpec {
  readonly font: TitleValue["font"];
  readonly layer: TitleValue["layer"];
  readonly position?: TitleValue["position"];
  readonly size?: TitleValue["size"];
  readonly steps: readonly LookStep[];
  readonly style: TitleValue["style"];
  readonly text?: string;
  readonly times: readonly number[];
}

const renderTitle = (spec: TitleSpec) => {
  const title: TitleValue = {
    endUs: Micros.make(TITLE_FIXTURE.endUs),
    font: spec.font,
    id: TitleId.make("title-1"),
    inUs: Micros.make(TITLE_FIXTURE.inUs),
    layer: spec.layer,
    outUs: Micros.make(TITLE_FIXTURE.outUs),
    position: spec.position ?? "CENTRE",
    size: spec.size ?? "M",
    startUs: Micros.make(TITLE_FIXTURE.startUs),
    style: spec.style,
    text: spec.text ?? TITLE_FIXTURE.text,
  };

  return loadTitleFonts(document.fonts).then(() =>
    shoot(fixturePlan(spec.steps, [title]), spec.times)
  );
};

Object.assign(globalThis, {
  tapeDeckEngine: {
    cases: () => GOLDEN_CASES,
    render,
    renderTitle,
    renderTransition,
    titleCases: () => TITLE_CASES,
    transitionCases: () => TRANSITION_CASES,
  },
});
