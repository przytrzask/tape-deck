import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const overlay: EffectDef = {
  desc: "A video layer from your EZCO pack composited on top, the way a layer with a blend mode works in After Effects. Transparent videos (film perforations) let the picture show through their holes. Add it several times to stack layers.",
  frag: `uniform float p_mode, p_opacity;
vec3 blend(vec3 a, vec3 b, int m){
  if (m == 0) return 1. - (1. - a) * (1. - b);
  if (m == 1) return min(a + b, 1.);
  if (m == 2) return mix(2. * a * b, 1. - 2. * (1. - a) * (1. - b), step(.5, a));
  if (m == 3) return mix(2. * a * b, 1. - 2. * (1. - a) * (1. - b), step(.5, b));
  if (m == 4) return (1. - 2. * b) * a * a + 2. * b * a;
  if (m == 5) return a * b;
  if (m == 7) return max(a, b);
  return b;
}
void main(){
  vec3 a = texture(u_tex, v_uv).rgb;
  vec4 b = texture(u_aux, v_uv);
  o = vec4(mix(a, blend(a, b.rgb, int(p_mode + .5)), p_opacity * b.a), 1.);
}`,
  group: "LAYERS",
  id: "overlay",
  kind: "video",
  name: "OVERLAY LAYER",
  params: EFFECT_PARAMS.overlay,
};
