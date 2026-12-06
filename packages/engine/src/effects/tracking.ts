import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const tracking: EffectDef = {
  desc: "The heads drift off the recorded track: a band of torn, noisy lines crawls up the picture, and now and then the whole frame slips and rolls.",
  frag: `uniform float p_strength, p_height, p_speed, p_roll;
void main(){
  vec2 uv = v_uv;
  float cyc = fract(u_time * .2), id = floor(u_time * .2);
  float rolling = step(1. - p_roll, hash(vec2(id, 3.1))) * step(cyc, .3);
  float slip = rolling * smoothstep(0., .3, cyc);
  uv.y = fract(uv.y + slip);
  float line = floor(uv.y * u_res.y), fr = floor(u_time * 30.);
  float pos = fract(u_time * p_speed * .12);
  float d = abs(uv.y - pos); d = min(d, 1. - d);
  float m = smoothstep(p_height, 0., d) * p_strength;
  uv.x += (hash(vec2(line, fr)) - .5) * m * .06 + m * .012;
  vec3 c = texture(u_tex, uv).rgb;
  float streak = step(.86, hash(vec2(floor(gl_FragCoord.x / (6. + 30. * hash(vec2(line, 1.)))), line + fr)));
  c = mix(c, vec3(luma(c)), m * .6) + streak * m * .55;
  c *= 1. - rolling * smoothstep(.04, 0., abs(v_uv.y - (1. - slip)));
  o = vec4(clamp(c, 0., 1.), 1.);
}`,
  group: "TAPE",
  id: "tracking",
  kind: "plain",
  name: "TRACKING ERROR",
  params: EFFECT_PARAMS.tracking,
};
