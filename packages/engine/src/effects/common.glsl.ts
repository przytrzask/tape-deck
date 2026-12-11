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
uniform float u_frame;
float h11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 h22(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float px1080(float px){ return px * u_res.y / 1080.; }
vec3 src(vec2 p){ return (p.x < 0. || p.x > 1. || p.y < 0. || p.y > 1.) ? vec3(0.) : texture(u_tex, vec2(p.x, 1. - p.y)).rgb; }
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
  frag: `uniform float u_scaleX; uniform float u_scaleY;
void main(){
  vec2 s = (v_uv - .5) * vec2(u_scaleX, u_scaleY) + .5;
  o = (any(lessThan(s, vec2(0.))) || any(greaterThan(s, vec2(1.)))) ? vec4(0, 0, 0, 1) : vec4(texture(u_tex, s).rgb, 1.);
}`,
  id: "source",
};

export const COPY: Pass = {
  frag: `void main(){ o = vec4(texture(u_tex, v_uv).rgb, 1.); }`,
  id: "copy",
};
