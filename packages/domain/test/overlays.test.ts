import { describe, expect, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";

import { BRIGHT_OVERLAY, blendHint } from "../src/assets.js";
import {
  createProject,
  setInstanceOverlay,
  toggleEffect,
} from "../src/edits.js";
import { BLEND_MODES, BlendMode, blendIndex } from "../src/effects.js";
import { AssetId, ProjectId } from "../src/ids.js";
import { lookFromSteps } from "../src/look.js";

const EZCO_HINTS: readonly (readonly [string, string])[] = [
  ["EZCO-8mmGrain/16x9/8mmGrain_16x9_HardLight.mp4", "HARD LIGHT"],
  ["EZCO-8mmGrain/16x9/8mmGrain_16x9NoPerf_HardLight.mp4", "HARD LIGHT"],
  ["EZCO-Toolbox-23/FILM-GRAIN/EZCO-16mm-Burn01-HardLight.mov", "HARD LIGHT"],
  ["EZCO-8mmGrain/Clean/8mmGrain_Cleaner_Overlay.mp4", "OVERLAY"],
  ["EZCO-8mmGrain/Texture/8mmTexture_Burn_Lighten.mp4", "LIGHTEN"],
  ["EZCO-DirtyLetterboxes2-HD/Dirty Frames/16x9_Multiply.mov", "MULTIPLY"],
  ["EZCO-DirtyLetterboxes2-HD/Dirty Frames/2.35x1_Multiply.mov", "MULTIPLY"],
  [
    "EZCO-DirtyLetterboxes2-HD/Film Perforations/16mm_Perf50D_Alpha_Normal.mov",
    "NORMAL",
  ],
  ["EZCO-LensVignettes/Spherical/Helios/Vignette_01.png", "MULTIPLY"],
  ["EZCO-Gritty-HD/Elements/EZCO-Overlay04-Matte.mp4", "SCREEN"],
  ["EZCO-Gritty-HD/Hole Punches/EZCO-PunchCombo04-Matte.mp4", "SCREEN"],
  ["Film Burns/Burn05.mov", "SCREEN"],
  ["EZCO-Toolbox-23/VHS/EZCO-VHS-Play08.mp4", "SCREEN"],
  ["EZCO-8mmGrain/Texture/8mmTexture_Perf.mp4", "SCREEN"],
];

const Segment = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9 ]{1,12}$/u));

describe("blend hints from overlay file names", () => {
  it("map the EZCO file names to the mode they are made for", () => {
    expect(EZCO_HINTS.map(([id]) => [id, blendHint(id)])).toEqual(EZCO_HINTS);
  });

  it.effect.prop(
    "a hint word at the end of a file name decides the mode, whatever the folder and extension",
    {
      folder: Segment,
      mode: BlendMode,
      name: Segment,
    },
    ({ folder, mode, name }) =>
      Effect.sync(() => {
        const word = {
          ADD: "Add",
          "HARD LIGHT": "HardLight",
          LIGHTEN: "Lighten",
          MULTIPLY: "Multiply",
          NORMAL: "Alpha_Normal",
          OVERLAY: "Overlay",
          SCREEN: "Screen",
          "SOFT LIGHT": "SoftLight",
        }[mode];

        expect(blendHint(`${folder}/${name}_${word}.mov`)).toBe(mode);
      })
  );

  it.effect.prop(
    "without a hint, bright videos multiply and dark ones screen, but burns, flashes and leaks always screen",
    {
      brightness: Schema.Finite.check(
        Schema.isBetween({ maximum: 1, minimum: 0 })
      ),
      light: Schema.Literals(["Burn", "Flash", "LightLeak", "Flare"]),
      name: Schema.String.check(Schema.isPattern(/^Card\d{1,3}$/u)),
    },
    ({ brightness, light, name }) =>
      Effect.sync(() => {
        expect(blendHint(`Gritty/${name}-Matte.mp4`, brightness)).toBe(
          brightness >= BRIGHT_OVERLAY ? "MULTIPLY" : "SCREEN"
        );
        expect(blendHint(`Burns/${light}${name}.mov`, brightness)).toBe(
          "SCREEN"
        );
        expect(blendHint(`Gritty/${name}.mp4`)).toBe("SCREEN");
      })
  );

  it.effect.prop(
    "every hint is a mode of the BLEND select",
    { id: Schema.String },
    ({ id }) =>
      Effect.sync(() => {
        expect(BLEND_MODES).toContain(blendHint(id));
        expect(BLEND_MODES[blendIndex(blendHint(id))]).toBe(blendHint(id));
      })
  );
});

describe("picking an overlay video", () => {
  it.effect.prop(
    "OVERLAY LAYER added with a video starts on that video's suggested mode",
    { id: Schema.String.check(Schema.isPattern(/^[A-Za-z_]{1,10}\.mp4$/u)) },
    ({ id }) =>
      Effect.sync(() => {
        const project = createProject({
          id: ProjectId.make("overlay-test"),
          name: "Overlay test",
        });

        const layered = toggleEffect(project, {
          effectId: "overlay",
          overlay: AssetId.make(id),
        });

        expect(layered.look.effects[0]?.params.mode).toBe(
          blendIndex(blendHint(id))
        );
      })
  );

  it.effect.prop(
    "setting a source with a mode sets both; without one the mode is kept",
    { mode: BlendMode },
    ({ mode }) =>
      Effect.sync(() => {
        const look = lookFromSteps([
          { effectId: "overlay", params: { mode: 3 } },
        ]);

        const asset = Option.some(AssetId.make("Film Burns/Burn05.mov"));
        const moded = setInstanceOverlay(look, 1, asset, mode);
        const kept = setInstanceOverlay(look, 1, asset);

        expect(moded.effects[0]?.params.mode).toBe(blendIndex(mode));
        expect(moded.effects[0]?.overlay).toEqual(asset);
        expect(kept.effects[0]?.params.mode).toBe(3);
      })
  );
});
