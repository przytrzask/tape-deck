import type { EffectIdValue, ParamSpec } from "@tape-deck/domain";

export type EffectKind = "feedback" | "plain" | "text" | "video";

export type Uniforms = Readonly<Record<string, number>>;

export interface EnvelopeTime {
  readonly clipFrame: number;
  readonly fps: number;
  readonly frame: number;
}

export interface EffectDef {
  readonly desc: string;
  readonly envelope?: (at: EnvelopeTime, params: Uniforms) => Uniforms;
  readonly frag: string;
  readonly group: string;
  readonly id: EffectIdValue;
  readonly kind: EffectKind;
  readonly name: string;
  readonly params: readonly ParamSpec[];
}
