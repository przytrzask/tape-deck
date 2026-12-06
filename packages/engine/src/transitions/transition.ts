import type { TransitionValue } from "@tape-deck/domain";

import type { Pass } from "../effects/common.glsl.js";

export interface TransitionDef extends Pass {
  readonly both: boolean;
  readonly kind: Exclude<TransitionValue, "CUT">;
}
