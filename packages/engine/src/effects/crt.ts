import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const crt: EffectDef = {
  desc: "The living-room television: curved glass, visible scanlines, an aperture-grille mask, glow around highlights and dark corners.",
  frag: `uniform float p_curve, p_lines, p_scan, p_mask, p_glow, p_vig;
void main(){
  vec2 uv = v_uv * 2. - 1.;
  uv += uv * (uv.yx * uv.yx) * p_curve * .18;
  uv = uv * .5 + .5;
  if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) { o = vec4(0, 0, 0, 1); return; }
  vec3 c = texture(u_tex, uv).rgb;
  vec3 g = vec3(0.);
  for (int i = 0; i < 8; i++) { float a = float(i) * .785; g += texture(u_tex, uv + vec2(cos(a), sin(a)) * 5. / u_res).rgb; }
  c += max(g / 8. - .45, 0.) * p_glow * 1.6;
  c *= 1. - p_scan * (.5 - .5 * cos(uv.y * p_lines * 6.2832));
  vec3 m = vec3(1. - p_mask * .6); int k = int(mod(gl_FragCoord.x, 3.)); m[k] = 1.;
  c *= m * (1. + p_mask * .35);
  c *= mix(1., pow(clamp(16. * uv.x * uv.y * (1. - uv.x) * (1. - uv.y), 0., 1.), .3), p_vig);
  vec2 e = smoothstep(0., .012 + p_curve * .01, uv) * smoothstep(0., .012 + p_curve * .01, 1. - uv);
  o = vec4(clamp(c * e.x * e.y, 0., 1.), 1.);
}`,
  group: "DISPLAY",
  id: "crt",
  kind: "plain",
  name: "CRT MONITOR",
  params: EFFECT_PARAMS.crt,
};
