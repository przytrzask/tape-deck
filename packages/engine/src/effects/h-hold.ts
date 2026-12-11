import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const hHold: EffectDef = {
  desc: "The horizontal hold has lost its place: each line starts later than the one above, so the picture leans over and wraps round, with the black of the blanking between.",
  frag: `uniform float p_slip;
void main(){
  if (abs(p_slip) <= .0001) { o = vec4(texture(u_tex, v_uv).rgb, 1.); return; }
  vec2 p = vec2(v_uv.x, 1. - v_uv.y);
  p.x += p_slip * (1. + 2.6 * (p.y - .5));
  float blank = 1. - smoothstep(.455, .47, abs(fract(p.x) - .5));
  p.x = fract(p.x);
  o = vec4(clamp(src(p) * blank, 0., 1.), 1.);
}`,
  group: "SIGNAL",
  id: "h-hold",
  kind: "plain",
  name: "H-HOLD SLIP",
  params: EFFECT_PARAMS["h-hold"],
};
