import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const headSwitch: EffectDef = {
  desc: "The flagging strip at the bottom of every VHS frame, where the drum hands over from one head to the other and the last lines tear off to the side.",
  frag: `uniform float p_height, p_strength;
void main(){
  float h = p_height * .06;
  float m = smoothstep(h, h * .2, v_uv.y) * p_strength;
  float line = floor(v_uv.y * u_res.y), fr = floor(u_time * 30.);
  vec3 c = texture(u_tex, v_uv + vec2(m * (.03 + .05 * hash(vec2(line, fr))), 0.)).rgb;
  c = mix(c, vec3(hash(vec2(gl_FragCoord.x * .1, line + fr * 13.))), m * .3);
  o = vec4(c, 1.);
}`,
  group: "TAPE",
  id: "head-switch",
  kind: "plain",
  name: "HEAD SWITCHING",
  params: EFFECT_PARAMS["head-switch"],
};
