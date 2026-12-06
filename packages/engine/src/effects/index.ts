import type { EffectIdValue } from "@tape-deck/domain";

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

export { PRESETS } from "@tape-deck/domain";

export type { Preset } from "@tape-deck/domain";
