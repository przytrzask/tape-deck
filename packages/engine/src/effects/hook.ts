import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const hook: EffectDef = {
  desc: "The line oscillator still catching up after the blanking bar: the top lines of the picture are pulled sideways and straighten within a few dozen lines. The picture is held part-way through a roll, so its top edge and the black bar above it show.",
  frag: `uniform float p_bend, p_at;
void main(){
  vec2 p = vec2(v_uv.x, 1. - v_uv.y);
  float roll = fract(1. - p_at);
  float rolled = p.y + roll;
  float bar = smoothstep(0., .012, abs(fract(rolled) - .5) - .465);
  p.y = fract(rolled);
  p.x += p_bend * exp(-p.y * 11.);
  vec3 col = src(p) * (1. - bar * step(.001, roll));
  o = vec4(clamp(col, 0., 1.), 1.);
}`,
  group: "TAPE",
  id: "hook",
  kind: "plain",
  name: "HOOK",
  params: EFFECT_PARAMS.hook,
};
