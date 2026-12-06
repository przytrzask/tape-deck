import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const camcorder: EffectDef = {
  desc: "The look of a consumer camcorder sensor: milky lifted blacks, warm cast, soft contrast and highlights that bloom when you point at the sun or the snow.",
  frag: `uniform float p_sat, p_warm, p_contrast, p_lift, p_bloom;
void main(){
  vec3 c = texture(u_tex, v_uv).rgb;
  vec3 b = vec3(0.);
  for (int i = 0; i < 8; i++) { float a = float(i) * .785; b += texture(u_tex, v_uv + vec2(cos(a), sin(a)) * 7. / u_res).rgb; }
  c += max(b / 8. - .55, 0.) * p_bloom * 1.8;
  c = mix(vec3(luma(c)), c, p_sat);
  c *= vec3(1. + p_warm * .10, 1. + p_warm * .02, 1. - p_warm * .12);
  c = (c - .5) * p_contrast + .5;
  c = c * (1. - p_lift * 1.4) + p_lift;
  o = vec4(clamp(c, 0., 1.), 1.);
}`,
  group: "GRADE",
  id: "camcorder",
  kind: "plain",
  name: "CAMCORDER COLOUR",
  params: EFFECT_PARAMS.camcorder,
};
