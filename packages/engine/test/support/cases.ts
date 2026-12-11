import type { EffectIdValue, LookStep } from "@tape-deck/domain";

import { EFFECTS, PRESETS, effectNumber } from "../../src/effects/index.ts";

export const FIXTURE = {
  fps: 30,
  frames: [0, 45, 90],
  height: 180,
  lengthFrames: 91,
  sourceHeight: 270,
  sourceWidth: 480,
  wallStartUs: 1_768_386_720_000_000,
  width: 320,
} as const;

export const POC_GOLDEN_EFFECTS: readonly string[] = [
  "camcorder",
  "crt",
  "dither",
  "scan-processor",
  "vhs-tape",
];

export interface GoldenCase {
  readonly cutFrame?: number;
  readonly frames?: readonly number[];
  readonly id: string;
  readonly label: string;
  readonly origin: "engine" | "poc";
  readonly steps: readonly LookStep[];
}

const slug = (name: string) =>
  name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-|-$/gu, "");

const CLIP_START = { cutFrame: 40, frames: [0, 2, 6, 45, 90] } as const;

const TIMING: Partial<
  Record<EffectIdValue, Pick<GoldenCase, "cutFrame" | "frames">>
> = {
  degauss: CLIP_START,
  "light-leak": { frames: [0, 30, 33, 45, 90] },
  "switch-on": CLIP_START,
};

export const caseFrames = (golden: GoldenCase): readonly number[] =>
  golden.frames ?? FIXTURE.frames;

export const GOLDEN_CASES: readonly GoldenCase[] = [
  ...EFFECTS.map((effect): GoldenCase => ({
    ...TIMING[effect.id],
    id: `effect-${effect.id}`,
    label: `${effectNumber(effect.id)} ${effect.name}`,
    origin: POC_GOLDEN_EFFECTS.includes(effect.id) ? "poc" : "engine",
    steps: [
      effect.id === "overlay"
        ? { effectId: effect.id, overlay: "fixture-burn" }
        : { effectId: effect.id },
    ],
  })),
  {
    id: "overlay-alpha",
    label: "OVERLAY LAYER · transparent perforation, NORMAL",
    origin: "engine",
    steps: [
      {
        effectId: "overlay",
        overlay: "fixture-perforation-alpha",
        params: { mode: 6, opacity: 1 },
      },
    ],
  },
  {
    id: "overlay-key-off",
    label: "OVERLAY LAYER · green screen, KEY GREEN off",
    origin: "engine",
    steps: [
      {
        effectId: "overlay",
        overlay: "fixture-greenscreen",
        params: { mode: 6, opacity: 1 },
      },
    ],
  },
  {
    id: "overlay-key-green",
    label: "OVERLAY LAYER · green screen, KEY GREEN on",
    origin: "engine",
    steps: [
      {
        effectId: "overlay",
        overlay: "fixture-greenscreen",
        params: { key: 1, mode: 6, opacity: 1 },
      },
    ],
  },
  {
    id: "overlay-lighten",
    label: "OVERLAY LAYER · LIGHTEN",
    origin: "engine",
    steps: [
      {
        effectId: "overlay",
        overlay: "fixture-burn",
        params: { mode: 7, opacity: 1 },
      },
    ],
  },
  ...PRESETS.map((preset): GoldenCase => ({
    id: `preset-${slug(preset.name)}`,
    label: preset.name,
    origin: "engine",
    steps: preset.steps,
  })),
];

export const goldenFile = (caseId: string, frame: number) =>
  `${caseId}-f${String(frame).padStart(3, "0")}.png`;

export {
  TRANSITION_CASES,
  TRANSITION_FIXTURE,
  TRANSITION_PROGRESS,
  transitionFile,
} from "./transition-cases.ts";

export type { TransitionCase } from "./transition-cases.ts";

export {
  TITLE_CASES,
  TITLE_FIXTURE,
  TITLE_PROGRESS,
  titleFile,
  titleTimeUs,
} from "./title-cases.ts";

export type { TitleCase } from "./title-cases.ts";
