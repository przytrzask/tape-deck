import { frameTimeUs, lookFromSteps, planFilm } from "@tape-deck/domain";
import type { LookStep } from "@tape-deck/domain";
import { Option } from "effect";

import { createEngine } from "../../src/engine.ts";
import { createTestFrames } from "../../src/frames.ts";
import { FIXTURE, GOLDEN_CASES } from "../support/cases.ts";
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

const render = (spec: RenderSpec) => {
  const canvas = new OffscreenCanvas(FIXTURE.width, FIXTURE.height);
  const engine = createEngine(canvas);

  const frames = createTestFrames({
    fps: FIXTURE.fps,
    height: FIXTURE.sourceHeight,
    width: FIXTURE.sourceWidth,
  });

  engine.resize(FIXTURE.width, FIXTURE.height);
  engine.setPlan(fixturePlan(spec.steps));

  const shots = spec.frames.map((frame) => {
    engine.renderAt(frameTimeUs(FIXTURE.fps, frame), frames);

    return readCanvas(canvas);
  });

  engine.dispose();

  return shots;
};

Object.assign(globalThis, {
  tapeDeckEngine: { cases: () => GOLDEN_CASES, render },
});
