export { createEngine } from "./engine.js";

export { EngineFailed } from "./errors.js";

export type { Engine, EngineCanvas } from "./engine.js";

export {
  COMMON,
  COPY,
  EFFECTS,
  EFFECTS_BY_ID,
  PRESETS,
  SOURCE,
  VERT,
  effectNumber,
} from "./effects/index.js";

export type { EffectDef, EffectKind, Pass, Preset } from "./effects/index.js";

export {
  GREEN_SCREEN_CARD,
  SCREEN_GREEN,
  createTestFrames,
  greenScreenCard,
  isGreenScreenFixture,
  isTransparentFixture,
} from "./frames.js";

export type { FrameSource, TestFramesOptions } from "./frames.js";

export {
  FrameRing,
  MAX_GHOST_FRAMES,
  ghostDepth,
  ghostWindowStart,
} from "./history.js";

export { drawStamp } from "./stamp.js";

export { TRANSITIONS, transitionPass } from "./transitions/index.js";

export type { TransitionDef } from "./transitions/index.js";

export type { StampContext } from "./stamp.js";
