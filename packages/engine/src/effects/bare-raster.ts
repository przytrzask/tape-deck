import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const bareRaster: EffectDef = {
  desc: "The tube's raster lit with no signal on it, a grey field of scan lines, as a set shows for a moment after switch-on. Over the picture it lifts the blacks into lit lines.",
  frag: `uniform float p_raster, p_picture;
void main(){
  vec3 col = p_picture > .5 ? texture(u_tex, v_uv).rgb : vec3(0.);
  float lines = .5 + .5 * cos(6.2832 * gl_FragCoord.y / max(px1080(4.5), 3.));
  col += p_raster * vec3(.9, .95, 1.) * (.6 + .4 * lines);
  o = vec4(clamp(col, 0., 1.), 1.);
}`,
  group: "DISPLAY",
  id: "bare-raster",
  kind: "plain",
  name: "BARE RASTER",
  params: EFFECT_PARAMS["bare-raster"],
};
