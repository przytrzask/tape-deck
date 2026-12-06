import type { TransitionDef } from "./transition.js";

export const staticSnow: TransitionDef = {
  both: false,
  frag: `uniform float u_progress, u_cut;
void main(){
  vec3 c = texture(u_tex, v_uv).rgb;
  float fr = floor(u_time * 60.);
  float grain = max(1., u_res.y / 540.);
  vec2 cell = floor(gl_FragCoord.xy / (vec2(1.5, 2.) * grain));
  float snow = hash(cell + fr * vec2(17.13, 9.71));
  float line = hash(vec2(floor(gl_FragCoord.y / (2. * grain)), fr + 3.));
  float level = snow * .85 + line * .25 - .05;
  float bar = smoothstep(.12, 0., abs(fract(v_uv.y * .7 + hash(vec2(fr, 5.))) - .5)) * .25;
  vec3 snowy = vec3(clamp(level + bar, 0., 1.));
  o = vec4(mix(snowy, c, .1), 1.);
}`,
  id: "transition-static",
  kind: "STATIC",
};
