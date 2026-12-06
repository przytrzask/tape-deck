import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const ghost: EffectDef = {
  desc: "An overdriven studio chain. Every frame leaves a decaying afterimage, and the red and blue channels drift apart as if copied through one deck too many.",
  frag: `uniform float p_decay, p_split, p_drift;
void main(){
  float s = p_split / u_res.x;
  vec3 cur = vec3(texture(u_tex, v_uv + vec2(s, 0.)).r, texture(u_tex, v_uv).g, texture(u_tex, v_uv - vec2(s, 0.)).b);
  vec3 prev = texture(u_prev, v_uv - vec2(p_drift / u_res.x, 0.)).rgb;
  o = vec4(max(cur, prev * p_decay), 1.);
}`,
  group: "SIGNAL",
  id: "ghost",
  kind: "feedback",
  name: "CHROMA GHOST",
  params: EFFECT_PARAMS.ghost,
};
