import type { EffectIdValue } from "@tape-deck/domain";

import { bareRaster } from "./bare-raster.js";
import { camcorder } from "./camcorder.js";
import { crt } from "./crt.js";
import { datestamp } from "./datestamp.js";
import { degauss } from "./degauss.js";
import { digitalGlitch } from "./digital-glitch.js";
import { dither } from "./dither.js";
import type { EffectDef } from "./effect.js";
import { ghost } from "./ghost.js";
import { hHold } from "./h-hold.js";
import { headSwitch } from "./head-switch.js";
import { hook } from "./hook.js";
import { lensFinish } from "./lens-finish.js";
import { lightLeak } from "./light-leak.js";
import { lineJitter } from "./line-jitter.js";
import { overlay } from "./overlay.js";
import { rgbSplit } from "./rgb-split.js";
import { scanProcessor } from "./scan-processor.js";
import { channelStatic } from "./static.js";
import { switchOn } from "./switch-on.js";
import { tracking } from "./tracking.js";
import { vhsTape } from "./vhs-tape.js";

export type {
  EffectDef,
  EffectKind,
  EnvelopeTime,
  Uniforms,
} from "./effect.js";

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
  channelStatic,
  hook,
  hHold,
  digitalGlitch,
  bareRaster,
  degauss,
  switchOn,
  lensFinish,
  rgbSplit,
  lightLeak,
];

export const effectNumber = (effectId: EffectIdValue) =>
  String(EFFECTS.findIndex((effect) => effect.id === effectId) + 1).padStart(
    3,
    "0"
  );

export const EFFECTS_BY_ID: Readonly<Record<EffectIdValue, EffectDef>> = {
  "bare-raster": bareRaster,
  camcorder,
  crt,
  datestamp,
  degauss,
  "digital-glitch": digitalGlitch,
  dither,
  ghost,
  "h-hold": hHold,
  "head-switch": headSwitch,
  hook,
  "lens-finish": lensFinish,
  "light-leak": lightLeak,
  "line-jitter": lineJitter,
  overlay,
  "rgb-split": rgbSplit,
  "scan-processor": scanProcessor,
  static: channelStatic,
  "switch-on": switchOn,
  tracking,
  "vhs-tape": vhsTape,
};

export { PRESETS } from "@tape-deck/domain";

export type { Preset } from "@tape-deck/domain";
