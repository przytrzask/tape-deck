import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const datestamp: EffectDef = {
  desc: "The camcorder on-screen display, burnt into the picture with the real date and time the clip was shot.",
  frag: `uniform float p_opacity;
void main(){
  vec3 c = texture(u_tex, v_uv).rgb;
  vec2 px = 1. / u_res;
  float sh = texture(u_aux, v_uv + vec2(-2., 2.) * px).a;
  float t = (texture(u_aux, v_uv).a * 2. + texture(u_aux, v_uv + vec2(1.5, 0.) * px).a + texture(u_aux, v_uv - vec2(1.5, 0.) * px).a) / 4.;
  vec3 tc = texture(u_aux, v_uv).rgb;
  c = mix(c, c * .35, sh * p_opacity * .8);
  c = mix(c, max(tc, vec3(.0)), t * p_opacity);
  o = vec4(c, 1.);
}`,
  group: "GRADE",
  id: "datestamp",
  kind: "text",
  name: "DATE STAMP",
  params: EFFECT_PARAMS.datestamp,
};
