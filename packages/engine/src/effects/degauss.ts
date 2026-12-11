import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";
import { degaussUniforms } from "./envelopes.js";

export const degauss: EffectDef = {
  desc: "The degaussing coil thumps: the picture swims, the beams land on the wrong phosphors so patches of false colour drift over it, and it settles. Once at the start of each clip, or about every two seconds.",
  envelope: degaussUniforms,
  frag: `uniform float p_coil, p_len, p_when;
uniform float e_degauss, e_jitter, e_snow, e_ca;
void main(){
  vec2 q = vec2(v_uv.x, 1. - v_uv.y);
  vec2 p = q;
  float line = floor(p.y * 480.);
  p.x += px1080(e_jitter) * (h21(vec2(line, u_frame)) - .5) / u_res.x;
  if (e_degauss > 0.) {
    vec2 c0 = p - .5;
    p += e_degauss * .03 * vec2(sin(c0.y * 9. + u_frame * 2.3), cos(c0.x * 7. + u_frame * 1.9)) * (.35 + length(c0));
  }
  vec2 c = p - .5;
  vec2 a = c * vec2(1., u_res.y / u_res.x);
  float spread = e_ca * .5 * (.25 + 3. * dot(a, a));
  vec3 col = vec3(src(.5 + c * (1. - spread)).r, src(p).g, src(.5 + c * (1. + spread)).b);
  col += e_snow * (h21(floor(gl_FragCoord.xy / vec2(px1080(2.), px1080(1.))) + u_frame * 13.7) - .42);
  if (e_degauss > 0.) {
    float ph = sin(q.x * 4.1 + u_frame * .9) + sin(q.y * 5.3 - u_frame * 1.3) + sin((q.x + q.y) * 3.1 + u_frame * .5);
    vec3 tint = .5 + .5 * cos(6.2832 * (ph * .33 + vec3(0., .33, .67)));
    col *= mix(vec3(1.), tint * 1.7, clamp(e_degauss, 0., 1.));
  }
  o = vec4(clamp(col, 0., 1.), 1.);
}`,
  group: "DISPLAY",
  id: "degauss",
  kind: "plain",
  name: "DEGAUSS",
  params: EFFECT_PARAMS.degauss,
};
