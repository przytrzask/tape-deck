import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const rgbSplit: EffectDef = {
  desc: "A simple lens fringe: red, green and blue each drawn a little larger than the next about the centre, red and blue softened, and the three added back. Nothing shifts sideways, so the frame edges get no hard coloured lines.",
  frag: `uniform float p_amount;
vec3 soft(vec2 uv, float sigma){
  if (sigma * u_res.x < .2) return texture(u_tex, uv).rgb;
  vec3 sum = vec3(0.);
  for (int i = 0; i < 16; i++) {
    float r = sqrt((float(i) + .5) / 16.) * 2. * sigma;
    float a = float(i) * 2.39996;
    sum += texture(u_tex, uv + vec2(cos(a), sin(a) * u_res.x / u_res.y) * r).rgb;
  }
  return sum / 16.;
}
void main(){
  vec2 c = v_uv - .5;
  float r = soft(.5 + c / (1. + 2. * p_amount), .3 * p_amount).r;
  float g = texture(u_tex, .5 + c / (1. + p_amount)).g;
  float b = soft(v_uv, .42 * p_amount).b;
  o = vec4(clamp(vec3(r, g, b), 0., 1.), 1.);
}`,
  group: "SIGNAL",
  id: "rgb-split",
  kind: "plain",
  name: "RGB SPLIT",
  params: EFFECT_PARAMS["rgb-split"],
};
