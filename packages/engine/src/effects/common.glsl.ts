export const VERT = `#version 300 es
in vec2 a; out vec2 v_uv;
void main(){ v_uv = a * .5 + .5; gl_Position = vec4(a, 0., 1.); }`;

export const COMMON = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_tex;
uniform sampler2D u_prev;
uniform sampler2D u_aux;
uniform vec2 u_res;
uniform float u_time;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(float x){ float i = floor(x), f = fract(x); return mix(hash(vec2(i, 0.)), hash(vec2(i + 1., 0.)), smoothstep(0., 1., f)); }
float luma(vec3 c){ return dot(c, vec3(.299, .587, .114)); }
vec3 rgb2yiq(vec3 c){ return mat3(.299, .596, .211, .587, -.274, -.523, .114, -.322, .312) * c; }
vec3 yiq2rgb(vec3 c){ return mat3(1., 1., 1., .956, -.272, -1.106, .621, -.647, 1.703) * c; }
`;

export interface Pass {
  readonly frag: string;
  readonly id: string;
}

export const SOURCE: Pass = {
  frag: `uniform float u_srcAspect; uniform float u_fill;
void main(){
  float r = u_srcAspect / (u_res.x / u_res.y);
  vec2 s = v_uv - .5;
  if (u_fill > .5) { if (r > 1.) s.x /= r; else s.y *= r; }
  else            { if (r > 1.) s.y *= r; else s.x /= r; }
  s += .5;
  o = (any(lessThan(s, vec2(0.))) || any(greaterThan(s, vec2(1.)))) ? vec4(0, 0, 0, 1) : vec4(texture(u_tex, s).rgb, 1.);
}`,
  id: "source",
};

export const COPY: Pass = {
  frag: `void main(){ o = vec4(texture(u_tex, v_uv).rgb, 1.); }`,
  id: "copy",
};
