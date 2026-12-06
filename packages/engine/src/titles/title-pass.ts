import type { Pass } from "../effects/common.glsl.js";

export const TITLE_PASS: Pass = {
  frag: `void main(){
  vec3 c = texture(u_tex, v_uv).rgb;
  vec4 t = texture(u_aux, v_uv);
  o = vec4(mix(c, t.rgb, t.a), 1.);
}`,
  id: "titles",
};
