import { Option, Schema } from "effect";

import { EffectId, defaultParams } from "./effects.js";
import type { EffectIdValue } from "./effects.js";
import { AssetId } from "./ids.js";

export const EffectInstance = Schema.Struct({
  effectId: EffectId,
  enabled: Schema.Boolean,
  overlay: Schema.Option(AssetId),
  params: Schema.Record(Schema.String, Schema.Finite),
  uid: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
}).annotate({
  description:
    "One effect in a look. `uid` is unique within the project, `params` holds the effect's slider and select values, and `overlay` names the video of an OVERLAY LAYER",
});

export type EffectInstanceValue = typeof EffectInstance.Type;

export const Look = Schema.Struct({
  effects: Schema.Array(EffectInstance),
}).annotate({
  description: "An ordered effect chain; it runs first to last",
});

export type LookValue = typeof Look.Type;

export interface LookStep {
  readonly effectId: EffectIdValue;
  readonly overlay?: string;
  readonly params?: Readonly<Record<string, number>>;
}

export const instanceFromStep = (
  step: LookStep,
  uid: number
): EffectInstanceValue => ({
  effectId: step.effectId,
  enabled: true,
  overlay:
    step.overlay === undefined
      ? Option.none()
      : Option.some(AssetId.make(step.overlay)),
  params: { ...defaultParams(step.effectId), ...step.params },
  uid,
});

export const lookFromSteps = (
  steps: readonly LookStep[],
  firstUid = 1
): LookValue => ({
  effects: steps.map((step, index) => instanceFromStep(step, firstUid + index)),
});
