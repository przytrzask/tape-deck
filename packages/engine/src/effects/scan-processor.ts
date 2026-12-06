import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const scanProcessor: EffectDef = {
  desc: "A 1970s raster scan processor. The picture becomes horizontal lines that are pushed upward by brightness, so faces and mountains become relief maps of light.",
  frag: `uniform float p_spacing, p_amp, p_thick, p_tint, p_mix;
void main(){
  float py = gl_FragCoord.y;
  vec3 acc = vec3(0.);
  float j0 = floor((py - p_amp) / p_spacing) - 1.;
  for (int k = 0; k < 96; k++) {
    float by = (j0 + float(k) + .5) * p_spacing;
    if (by > py + p_spacing) break;
    vec3 c = texture(u_tex, vec2(v_uv.x, by / u_res.y)).rgb;
    float l = luma(c);
    float d = abs(py - (by + l * p_amp));
    acc = max(acc, mix(c, vec3(.55, .9, 1.) * (l * 1.3 + .1), p_tint) * smoothstep(p_thick, 0., d) * (.35 + l));
  }
  o = vec4(mix(texture(u_tex, v_uv).rgb, clamp(acc * 1.4, 0., 1.), p_mix), 1.);
}`,
  group: "SIGNAL",
  id: "scan-processor",
  kind: "plain",
  name: "SCAN PROCESSOR",
  params: EFFECT_PARAMS["scan-processor"],
};
