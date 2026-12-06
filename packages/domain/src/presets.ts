import { Schema } from "effect";

import type { LookStep } from "./look.js";

export const OVERLAY_ASSETS = {
  filmBurn05: "Film Burns/Burn05.mov",
  grain8mm: "EZCO-8mmGrain/16x9/8mmGrain_16x9NoPerf_HardLight.mp4",
  vhsPlay02: "EZCO-Toolbox-23/VHS/EZCO-VHS-Play02.mp4",
  vhsPlay08: "EZCO-Toolbox-23/VHS/EZCO-VHS-Play08.mp4",
} as const;

export const PRESET_NAMES = [
  "CAMCORDER '94",
  "WORN RENTAL TAPE",
  "PLAY ▶ SCREEN",
  "8MM HOME MOVIE",
  "SCAN PROCESSOR",
  "OVERDRIVE CHAIN",
  "FRAME GRABBER",
] as const;

export const PresetName = Schema.Literals(PRESET_NAMES).annotate({
  description: `A built-in look: ${PRESET_NAMES.join(", ")}`,
});

export type PresetNameValue = typeof PresetName.Type;

export interface Preset {
  readonly name: PresetNameValue;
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
        overlay: OVERLAY_ASSETS.vhsPlay08,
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
        overlay: OVERLAY_ASSETS.vhsPlay02,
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
        overlay: OVERLAY_ASSETS.grain8mm,
        params: { mode: 2, opacity: 0.55 },
      },
      {
        effectId: "overlay",
        overlay: OVERLAY_ASSETS.filmBurn05,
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

export const presetNamed = (name: PresetNameValue): Preset =>
  PRESETS.find((preset) => preset.name === name) ?? {
    name,
    steps: [],
  };
