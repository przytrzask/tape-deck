import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const channelStatic: EffectDef = {
  desc: "A receiver tuned to no station with its gain right up: short dashes of noise, now and then a spark, and a level that drifts unevenly down the glass.",
  frag: `uniform float p_amount;
void main(){
  vec3 col = texture(u_tex, v_uv).rgb;
  float y = 1. - v_uv.y;
  float line = floor(y * 480.);
  float sd = line * 1.37 + u_frame * 23.9;
  float sx = gl_FragCoord.x / px1080(3.4) + h11(sd * 0.71) * 53.0;
  float si = floor(sx), sf = fract(sx);
  float v = mix(h21(vec2(si, sd)), h21(vec2(si + 1.0, sd)), sf * sf * (3.0 - 2.0 * sf));
  v = smoothstep(0.2, 0.86, v);
  v *= v;
  v += 0.5 * step(0.988, h21(vec2(floor(gl_FragCoord.x / px1080(17.0) + h11(sd) * 9.0), sd * 1.9)));
  v *= 0.8 + 0.2 * sin(y * 8.0 + u_frame * 2.1) + 0.1 * sin(y * 31.0 - u_frame * 4.7);
  col = mix(col, vec3(0.93, 0.97, 1.03) * clamp(v, 0.0, 1.0) * 0.74, p_amount);
  o = vec4(clamp(col, 0., 1.), 1.);
}`,
  group: "SIGNAL",
  id: "static",
  kind: "plain",
  name: "EMPTY-CHANNEL STATIC",
  params: EFFECT_PARAMS.static,
};
