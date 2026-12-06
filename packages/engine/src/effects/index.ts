import type { EffectIdValue, LookStep } from "@tape-deck/domain";

import { camcorder } from "./camcorder.js";
import { crt } from "./crt.js";
import { datestamp } from "./datestamp.js";
import { dither } from "./dither.js";
import type { EffectDef } from "./effect.js";
import { ghost } from "./ghost.js";
import { headSwitch } from "./head-switch.js";
import { lineJitter } from "./line-jitter.js";
import { overlay } from "./overlay.js";
import { scanProcessor } from "./scan-processor.js";
import { tracking } from "./tracking.js";
import { vhsTape } from "./vhs-tape.js";

export type { EffectDef, EffectKind } from "./effect.js";

export { COMMON, COPY, SOURCE, VERT } from "./common.glsl.js";

export type { Pass } from "./common.glsl.js";

export const EFFECTS: readonly EffectDef[] = [
  vhsTape,
  tracking,
  lineJitter,
  headSwitch,
  ghost,
  scanProcessor,
  dither,
  crt,
  camcorder,
  datestamp,
  overlay,
];

export const effectNumber = (effectId: EffectIdValue) =>
  String(EFFECTS.findIndex((effect) => effect.id === effectId) + 1).padStart(
    3,
    "0"
  );

export const EFFECTS_BY_ID: Readonly<Record<EffectIdValue, EffectDef>> = {
  camcorder,
  crt,
  datestamp,
  dither,
  ghost,
  "head-switch": headSwitch,
  "line-jitter": lineJitter,
  overlay,
  "scan-processor": scanProcessor,
  tracking,
  "vhs-tape": vhsTape,
};

export interface Preset {
  readonly name: string;
  readonly steps: readonly LookStep[];
}

export const PRESETS: readonly Preset[] = [
  {
    name: "CAMCORDER '94",
    steps: [
      { effectId: "camcorder" },
      { effectId: "vhs-tape" },
      { effectId: "line-jitter", params: { amount: 3, density: 0.25 } },
      { effectId: "head-switch" },
      { effectId: "datestamp" },
      { effectId: "crt", params: { curve: 0.15, mask: 0.1, scan: 0.2 } },
    ],
  },
  {
    name: "WORN RENTAL TAPE",
    steps: [
      { effectId: "camcorder", params: { lift: 0.1, sat: 0.8 } },
      {
        effectId: "vhs-tape",
        params: { bleed: 16, noise: 0.6, soft: 3.5, wobble: 1.1 },
      },
      { effectId: "tracking", params: { roll: 0.35, strength: 0.8 } },
      { effectId: "line-jitter", params: { amount: 9 } },
      { effectId: "head-switch", params: { height: 0.55 } },
      {
        effectId: "overlay",
        overlay: "vhs-play08",
        params: { mode: 0, opacity: 0.7 },
      },
    ],
  },
  {
    name: "PLAY ▶ SCREEN",
    steps: [
      { effectId: "camcorder" },
      { effectId: "vhs-tape" },
      { effectId: "head-switch" },
      {
        effectId: "overlay",
        overlay: "vhs-play02",
        params: { mode: 0, opacity: 0.9 },
      },
      { effectId: "crt" },
    ],
  },
  {
    name: "8MM HOME MOVIE",
    steps: [
      {
        effectId: "camcorder",
        params: { contrast: 1.05, lift: 0.08, sat: 0.85, warm: 0.7 },
      },
      {
        effectId: "overlay",
        overlay: "8mm-grain",
        params: { mode: 2, opacity: 0.55 },
      },
      {
        effectId: "overlay",
        overlay: "film-burn05",
        params: { mode: 0, opacity: 0.6 },
      },
    ],
  },
  {
    name: "SCAN PROCESSOR",
    steps: [
      { effectId: "scan-processor" },
      { effectId: "ghost", params: { decay: 0.5 } },
      { effectId: "crt", params: { scan: 0.5 } },
    ],
  },
  {
    name: "OVERDRIVE CHAIN",
    steps: [
      { effectId: "ghost", params: { decay: 0.85, drift: 3, split: 6 } },
      { effectId: "vhs-tape", params: { bleed: 20 } },
      { effectId: "line-jitter", params: { amount: 14, density: 0.5 } },
      { effectId: "crt" },
    ],
  },
  {
    name: "FRAME GRABBER",
    steps: [
      { effectId: "dither", params: { levels: 3, palette: 2, pixel: 3 } },
      { effectId: "crt", params: { curve: 0.5, glow: 0.6 } },
    ],
  },
];
