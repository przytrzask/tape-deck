import { EFFECT_PARAMS } from "@tape-deck/domain";

import type { EffectDef } from "./effect.js";

export const digitalGlitch: EffectDef = {
  desc: "A digital fault: slices of the picture slide sideways, some smear out from a single column, blocks jump out of place, and some slices part their colours, lose every other pair of lines or carry only noise. Each pattern holds for a few frames.",
  frag: `uniform float p_amount, p_step;
void main(){
  vec2 q = vec2(v_uv.x, 1. - v_uv.y);
  vec2 p = q;
  float line = floor(p.y * 480.);
  float gs = floor(u_frame / max(1., floor(p_step + .5))) + .5;
  float gSplit = 0., gInv = 0., gStripe = 0.;
  if (p_amount > 0.) {
    for (int i = 0; i < 2; i++) {
      float rows = i == 0 ? 9. : 37.;
      float b = floor(p.y * rows + h11(gs * 1.3 + float(i)) * 5.);
      float r = h21(vec2(b, gs + float(i) * 11.));
      if (r < p_amount * (i == 0 ? .5 : .28)) {
        p.x += (h21(vec2(b, gs * 1.7 + 3.)) - .5) * (i == 0 ? .42 : .16) * p_amount;
        float kind = h21(vec2(b, gs * 2.3 + 5.));
        if (kind < .22) p.x = min(p.x, .15 + .7 * h21(vec2(b, gs + 7.)));
        else if (kind < .5) gSplit += (h21(vec2(b, gs + 9.)) - .5) * .09 * p_amount;
        else if (kind > .9) gInv = 1.;
        else if (kind > .78) gStripe = 1.;
      }
    }
    vec2 g = floor(p * vec2(11., 8.));
    if (h21(g + gs * 3.3) < p_amount * .16) p += (h22(g + gs) - .5) * vec2(.34, .2);
  }
  vec3 col = src(p);
  if (p_amount > 0.) {
    if (abs(gSplit) > .0005) { col.r = src(p + vec2(gSplit, 0.)).r; col.b = src(p - vec2(gSplit, 0.)).b; }
    col = mix(col, vec3(.1 + .3 * h21(vec2(floor(gl_FragCoord.x / px1080(9.)), line + gs))) * vec3(.8, .9, 1.), gInv * .8);
    col *= 1. - gStripe * step(.5, fract(q.y * u_res.y / px1080(6.)));
  }
  o = vec4(clamp(col, 0., 1.), 1.);
}`,
  group: "SIGNAL",
  id: "digital-glitch",
  kind: "plain",
  name: "DIGITAL GLITCH",
  params: EFFECT_PARAMS["digital-glitch"],
};
