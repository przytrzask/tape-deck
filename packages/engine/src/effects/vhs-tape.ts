import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const vhsTape: EffectDef = {
  desc: "The tape itself. VHS stores colour at a fraction of the detail of brightness, so colour smears sideways past the edges it belongs to, the picture goes soft, and every line carries a little hiss.",
  frag: `uniform float p_soft, p_bleed, p_shift, p_noise, p_wobble, p_sat;
void main(){
  float line = floor(v_uv.y * u_res.y);
  vec2 uv = v_uv;
  uv.x += (vnoise(v_uv.y * 6. + u_time * 1.7) - .5) * p_wobble * .004 + (hash(vec2(line, floor(u_time * 30.))) - .5) * p_wobble * .0008;
  float px = 1. / u_res.x;
  float Y = 0., wy = 0.;
  for (int i = -6; i <= 6; i++) { float f = float(i); float w = exp(-f * f / 18.);
    Y += rgb2yiq(texture(u_tex, uv + vec2(f * px * p_soft / 3., 0.)).rgb).x * w; wy += w; }
  Y /= wy;
  vec2 IQ = vec2(0.); float wc = 0.;
  for (int i = -8; i <= 8; i++) { float f = float(i); float w = exp(-f * f / 32.);
    IQ += rgb2yiq(texture(u_tex, uv + vec2((f * p_bleed / 8. - p_shift) * px, 0.)).rgb).yz * w; wc += w; }
  IQ = IQ / wc * p_sat;
  float fr = floor(u_time * 30.);
  Y += (hash(vec2(gl_FragCoord.x, line + fr * 17.)) - .5) * p_noise * .12;
  Y += (hash(vec2(line, fr)) - .5) * p_noise * .04;
  IQ += (vec2(hash(vec2(line, fr + 1.)), hash(vec2(line + 9., fr))) - .5) * p_noise * .05;
  o = vec4(clamp(yiq2rgb(vec3(Y, IQ)), 0., 1.), 1.);
}`,
  group: "TAPE",
  id: "vhs-tape",
  kind: "plain",
  name: "VHS TAPE",
  params: EFFECT_PARAMS["vhs-tape"],
};
