import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const lineJitter: EffectDef = {
  desc: "Timebase error. Without a time-base corrector each scanline starts a hair early or late, so verticals shiver and edges tear sideways.",
  frag: `uniform float p_amount, p_block, p_rate, p_density, p_split;
void main(){
  float slice = floor(v_uv.y * u_res.y / p_block), t = floor(u_time * p_rate);
  float on = step(1. - p_density, hash(vec2(slice * .7, t + 1.)));
  float off = (hash(vec2(slice, t)) - .5) * p_amount / u_res.x * on;
  float s = off * p_split * 1.5;
  o = vec4(texture(u_tex, v_uv + vec2(off + s, 0.)).r, texture(u_tex, v_uv + vec2(off, 0.)).g, texture(u_tex, v_uv + vec2(off - s, 0.)).b, 1.);
}`,
  group: "TAPE",
  id: "line-jitter",
  kind: "plain",
  name: "LINE JITTER",
  params: EFFECT_PARAMS["line-jitter"],
};
