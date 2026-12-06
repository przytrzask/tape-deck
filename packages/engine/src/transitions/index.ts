import type { TransitionValue } from "@tape-deck/domain";

import { fade } from "./fade.js";
import { staticSnow } from "./static.js";
import { trackingGlitch } from "./tracking-glitch.js";
import type { TransitionDef } from "./transition.js";

export type { TransitionDef } from "./transition.js";

export const TRANSITIONS: Readonly<
  Record<Exclude<TransitionValue, "CUT">, TransitionDef>
> = {
  FADE: fade,
  STATIC: staticSnow,
  TRACKING_GLITCH: trackingGlitch,
};

export const transitionPass = (kind: TransitionValue) =>
  kind === "CUT" ? undefined : TRANSITIONS[kind];
