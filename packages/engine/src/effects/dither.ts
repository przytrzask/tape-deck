import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const dither: EffectDef = {
  desc: "A 4×4 Bayer matrix crunches the picture down to a handful of levels, like a frame grabber or an early computer display.",
  frag: `uniform float p_pixel, p_levels, p_palette;
const float B[16] = float[16](0., 8., 2., 10., 12., 4., 14., 6., 3., 11., 1., 9., 15., 7., 13., 5.);
void main(){
  vec2 cell = floor(gl_FragCoord.xy / p_pixel);
  vec3 c = texture(u_tex, (cell * p_pixel + p_pixel * .5) / u_res).rgb;
  float th = (B[int(mod(cell.y, 4.)) * 4 + int(mod(cell.x, 4.))] + .5) / 16. - .5;
  if (p_palette > .5) c = vec3(luma(c));
  c = floor(c * (p_levels - 1.) + th + .5) / (p_levels - 1.);
  if (p_palette > 1.5 && p_palette < 2.5) c *= vec3(.35, 1., .45);
  if (p_palette > 2.5) c *= vec3(1., .7, .25);
  o = vec4(clamp(c, 0., 1.), 1.);
}`,
  group: "SIGNAL",
  id: "dither",
  kind: "plain",
  name: "ORDERED DITHER",
  params: EFFECT_PARAMS.dither,
};
