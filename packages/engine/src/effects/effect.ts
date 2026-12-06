import type { EffectIdValue, ParamSpec } from "@tape-deck/domain";

export type EffectKind = "feedback" | "plain" | "text" | "video";

export interface EffectDef {
  readonly desc: string;
  readonly frag: string;
  readonly group: string;
  readonly id: EffectIdValue;
  readonly kind: EffectKind;
  readonly name: string;
  readonly params: readonly ParamSpec[];
}
