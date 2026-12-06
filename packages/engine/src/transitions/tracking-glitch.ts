import type { TransitionDef } from "./transition.js";

export const trackingGlitch: TransitionDef = {
  both: true,
  frag: `uniform float u_progress, u_cut;
void main(){
  float p = clamp(u_progress, 0., 1.);
  float swing = sin(3.14159265 * p);
  float roll = smoothstep(0., 1., p);
  float line = floor(v_uv.y * u_res.y), fr = floor(u_time * 30.);
  vec2 uv = v_uv;
  float pos = fract(.15 + p * 1.7);
  float d = abs(uv.y - pos); d = min(d, 1. - d);
  float band = smoothstep(.14, 0., d) * swing;
  uv.x += (hash(vec2(line, fr)) - .5) * (.03 + .09 * band) * swing + band * .025;
  float y = uv.y + roll;
  vec3 c = y < 1. ? texture(u_tex, vec2(uv.x, y)).rgb : texture(u_aux, vec2(uv.x, y - 1.)).rgb;
  float gap = abs(y - 1.);
  c *= smoothstep(0., .035, gap);
  c += vec3(.55) * smoothstep(.012, 0., abs(gap - .045)) * swing;
  float streak = step(.82, hash(vec2(floor(gl_FragCoord.x / (5. + 26. * hash(vec2(line, 2.)))), line + fr)));
  c = mix(c, vec3(luma(c)), swing * .5) + streak * band * .6;
  o = vec4(clamp(c, 0., 1.), 1.);
}`,
  id: "transition-tracking-glitch",
  kind: "TRACKING_GLITCH",
};
