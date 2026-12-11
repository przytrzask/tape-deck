import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";
import { switchOnUniforms } from "./envelopes.js";

export const switchOn: EffectDef = {
  desc: "A set switched on: on the dark tube a spot runs out into a line, the line opens into the picture a little too far and comes back, and the bare grey raster flickers away to black. Once at the start of each clip, or again and again with a dark second before each.",
  envelope: switchOnUniforms,
  frag: `uniform float p_slow, p_raster, p_when;
uniform float e_openx, e_openy, e_raster, e_snow, e_gain, e_bloom;
void main(){
  vec2 p = vec2(v_uv.x, 1. - v_uv.y);
  vec2 open = max(vec2(e_openx, e_openy), 1.5 / u_res);
  float lit = 1.;
  if (open.x < .999 || open.y < .999) {
    vec2 q = (p - .5) / open + .5;
    lit = step(0., q.x) * step(q.x, 1.) * step(0., q.y) * step(q.y, 1.);
    p = clamp(q, 0., 1.);
  }
  vec3 col = src(p);
  if (e_bloom > 0.) {
    vec3 g = vec3(0.);
    for (int i = 0; i < 8; i++) { float a = float(i) * .785; g += src(p + vec2(cos(a), sin(a)) * px1080(14.) / u_res).rgb; }
    col += max(g / 8. - .45, 0.) * e_bloom * 1.6;
  }
  col += e_snow * (h21(floor(gl_FragCoord.xy / vec2(px1080(2.), px1080(1.))) + u_frame * 13.7) - .42);
  col = clamp((col + e_raster * vec3(.9, .95, 1.)) * lit, 0., 1.);
  vec3 lin = pow(col, vec3(2.2));
  lin = lin * e_gain / (1. + lin * max(e_gain - 1., 0.));
  o = vec4(clamp(pow(lin, vec3(1. / 2.2)), 0., 1.), 1.);
}`,
  group: "DISPLAY",
  id: "switch-on",
  kind: "plain",
  name: "SWITCH-ON",
  params: EFFECT_PARAMS["switch-on"],
};
