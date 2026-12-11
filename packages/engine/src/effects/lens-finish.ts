import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const lensFinish: EffectDef = {
  desc: "What the camera's lens and the print add last: the picture bows outward, colours part toward the corners along the spectrum, the corners darken and grain lies over it all. The defaults are those of a wide lens.",
  frag: `uniform float p_distort, p_ca, p_vignette, p_grain;
vec3 lens(vec2 s){ return (any(lessThan(s, vec2(0.))) || any(greaterThan(s, vec2(1.)))) ? vec3(0.) : texture(u_tex, s).rgb; }
void main(){
  float aspect = u_res.y / u_res.x;
  vec2 c = v_uv - .5;
  vec2 a = c * vec2(1., aspect);
  c *= (1. + p_distort * dot(a, a)) / (1. + p_distort * .25);
  vec2 ca = c * vec2(1., aspect);
  float r2 = dot(ca, ca);
  vec3 col = vec3(0.);
  vec3 wsum = vec3(0.);
  for (int i = 0; i < 7; i++) {
    float tt = float(i) / 6.;
    float sc = 1. + p_ca * (tt - .5) * (.25 + 3. * r2);
    vec3 w = max(vec3(1. - abs(tt) * 2.2, 1. - abs(tt - .5) * 2.6, 1. - abs(tt - 1.) * 2.2), 0.);
    col += lens(.5 + c * sc) * w;
    wsum += w;
  }
  col /= wsum;
  col *= max(mix(1., pow(max(1. - r2 * 1.25, 0.), 2.2), p_vignette), 0.);
  float g1 = h21(gl_FragCoord.xy + u_frame * 61.7) - .5;
  float g2 = h21(floor(gl_FragCoord.xy * .5) + u_frame * 17.3) - .5;
  vec3 gc = vec3(h21(gl_FragCoord.xy * 1.3 + u_frame * 7.1), h21(gl_FragCoord.xy * 1.7 + u_frame * 3.3), h21(gl_FragCoord.xy * .9 + u_frame * 9.9)) - .5;
  float lumc = dot(col, vec3(.3, .59, .11));
  col += (g1 * .7 + g2 * .5 + gc * .35) * p_grain * (.55 + .45 * (1. - lumc));
  o = vec4(clamp(col, 0., 1.), 1.);
}`,
  group: "DISPLAY",
  id: "lens-finish",
  kind: "plain",
  name: "LENS FINISH",
  params: EFFECT_PARAMS["lens-finish"],
};
