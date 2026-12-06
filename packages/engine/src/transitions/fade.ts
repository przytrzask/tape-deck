import type { TransitionDef } from "./transition.js";

export const fade: TransitionDef = {
  both: false,
  frag: `uniform float u_progress, u_cut;
void main(){
  vec3 c = texture(u_tex, v_uv).rgb;
  float k = u_progress < u_cut ? u_progress / max(u_cut, 1e-4) : (1. - u_progress) / max(1. - u_cut, 1e-4);
  k = smoothstep(0., 1., clamp(k, 0., 1.));
  float line = floor(v_uv.y * u_res.y), fr = floor(u_time * 30.);
  c = mix(c, vec3(luma(c)), k * .55);
  c += (hash(vec2(line, fr)) - .5) * .05 * k * (1. - k);
  o = vec4(clamp(c * (1. - k), 0., 1.), 1.);
}`,
  id: "transition-fade",
  kind: "FADE",
};
