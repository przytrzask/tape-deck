import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";
import { leakUniforms } from "./envelopes.js";

export const lightLeak: EffectDef = {
  desc: "Daylight leaking in through a gap in the camera: it floods in from one edge, white where it is strongest, then yellow, orange and deep red as it thins, its edge bent by noise. A new leak comes every second from its own side, as a flash or held.",
  envelope: leakUniforms,
  frag: `uniform float p_amount, p_rhythm;
uniform float e_leak, e_seed;
float leakNoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(h21(i), h21(i + vec2(1., 0.)), f.x), mix(h21(i + vec2(0., 1.)), h21(i + vec2(1., 1.)), f.x), f.y);
}
float fractal(vec2 p){ return (leakNoise(p) + .5 * leakNoise(p * 2. + 3.7)) / 1.5; }
vec4 ramp(float d){
  vec4 c0 = vec4(1., .965, .871, 1.), c1 = vec4(1., .769, .251, .96), c2 = vec4(.976, .412, .157, .82), c3 = vec4(.804, .11, .071, .44), c4 = vec4(.353, .024, .024, 0.);
  if (d < .2) return mix(c0, c1, max(d, 0.) / .2);
  if (d < .45) return mix(c1, c2, (d - .2) / .25);
  if (d < .74) return mix(c2, c3, (d - .45) / .29);
  return mix(c3, c4, clamp((d - .74) / .26, 0., 1.));
}
vec4 glow(float r){
  vec4 c0 = vec4(1., .925, .745, .95), c1 = vec4(1., .549, .157, .6), c2 = vec4(.902, .157, .078, 0.);
  return r < .42 ? mix(c0, c1, r / .42) : mix(c1, c2, clamp((r - .42) / .58, 0., 1.));
}
void main(){
  vec3 col = texture(u_tex, v_uv).rgb;
  if (e_leak < .03) { o = vec4(col, 1.); return; }
  float a = min(1., e_leak);
  vec2 p = vec2(v_uv.x, 1. - v_uv.y);
  float side = floor(h11(e_seed * 7.31 + 1.7) * 3.);
  float along = .2 + .6 * h11(e_seed * 3.17 + 4.1);
  vec2 np = p * vec2(2.1, 1.7) + e_seed * vec2(5.3, 9.1);
  vec2 q = p + (vec2(fractal(np), fractal(np + vec2(17.3, 4.9))) - .5) * .22;
  float d = side < .5 ? q.x : side < 1.5 ? 1. - q.x : q.y;
  vec2 at = side < .5 ? vec2(0., along) : side < 1.5 ? vec2(1., along) : vec2(along, 0.);
  vec4 g = ramp(d / (.26 + .7 * a));
  vec4 r = glow(length((q - at) / vec2(.3 + .5 * a, .4 + .5 * a)));
  vec3 light = 1. - (1. - g.rgb * g.a) * (1. - r.rgb * r.a);
  col = 1. - (1. - col) * (1. - light * min(1., .35 + a));
  o = vec4(clamp(col, 0., 1.), 1.);
}`,
  group: "GRADE",
  id: "light-leak",
  kind: "plain",
  name: "LIGHT LEAK",
  params: EFFECT_PARAMS["light-leak"],
};
