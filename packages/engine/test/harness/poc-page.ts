import { byId } from "@poc/effects.js";
import { Engine } from "@poc/engine.js";
import type { PocInstance } from "@poc/engine.js";
import { NO_TRANSITION, frameTimeUs, lookFromSteps } from "@tape-deck/domain";
import type { LookStep, Segment } from "@tape-deck/domain";
import { Option } from "effect";

import { createTestFrames } from "../../src/frames.ts";
import { drawStamp } from "../../src/stamp.ts";
import { FIXTURE } from "../support/cases.ts";
import { readCanvas } from "./read-canvas.ts";

export interface PocRenderSpec {
  readonly frames: readonly number[];
  readonly steps: readonly LookStep[];
}

const segment: Segment = {
  clipId: "fixture",
  endUs: frameTimeUs(FIXTURE.fps, FIXTURE.lengthFrames),
  inUs: 0,
  index: 0,
  look: { effects: [] },
  source: "fixture/clip.mp4",
  startUs: 0,
  transitionIn: NO_TRANSITION,
  wallStartUs: FIXTURE.wallStartUs,
};

const pocChain = (steps: readonly LookStep[]) =>
  lookFromSteps(steps).effects.map(
    (effect): PocInstance & { readonly overlay: string | undefined } => ({
      enabled: true,
      id: effect.effectId,
      overlay: Option.getOrUndefined(effect.overlay),
      params: {
        ...Object.fromEntries(
          (byId[effect.effectId]?.params ?? []).map((param) => [
            param.key,
            param.value,
          ])
        ),
        ...effect.params,
      },
      uid: effect.uid,
    })
  );

const render = (spec: PocRenderSpec) => {
  const canvas = document.createElement("canvas");
  const engine = new Engine(canvas);

  const frames = createTestFrames({
    fps: FIXTURE.fps,
    height: FIXTURE.sourceHeight,
    width: FIXTURE.sourceWidth,
  });

  const stamp = new OffscreenCanvas(FIXTURE.width, FIXTURE.height);
  const chain = pocChain(spec.steps);
  engine.resize(FIXTURE.width, FIXTURE.height);
  const last = Math.max(...spec.frames);
  const shots: string[] = [];

  for (let frame = 0; frame <= last; frame += 1) {
    const tUs = frameTimeUs(FIXTURE.fps, frame);
    const source = frames.source(segment, tUs);

    if (source !== undefined) {
      engine.render({
        aux: (instance) => {
          const step = chain.find((entry) => entry.uid === instance.uid);

          if (instance.id === "overlay" && step?.overlay !== undefined) {
            return frames.overlay(step.overlay, tUs) ?? null;
          }

          const context = stamp.getContext("2d");

          if (instance.id === "datestamp" && context !== null) {
            drawStamp(context, FIXTURE.wallStartUs + tUs, instance.params);

            return stamp;
          }

          return null;
        },
        chain,
        fill: true,
        srcAspect: FIXTURE.sourceWidth / FIXTURE.sourceHeight,
        time: tUs / 1_000_000,
        video: Object.assign(source, { readyState: 4 }),
      });
    }

    if (spec.frames.includes(frame)) {
      shots.push(readCanvas(canvas));
    }
  }

  return shots;
};

Object.assign(globalThis, { tapeDeckPoc: { render } });
