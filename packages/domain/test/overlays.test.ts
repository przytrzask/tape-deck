import { describe, expect, it } from "@effect/vitest";
import { Effect, Option, Result, Schema } from "effect";

import {
  BRIGHT_OVERLAY,
  GREEN_SCREEN_SHARE,
  OverlaySummary,
  blendHint,
  isGreenScreen,
} from "../src/assets.js";
import {
  createProject,
  setInstanceOverlay,
  setLook,
  toggleEffect,
} from "../src/edits.js";
import {
  BLEND_MODES,
  BlendMode,
  EFFECT_PARAMS,
  KEY_GREEN,
  KEY_OFF,
  blendIndex,
  isParamShown,
} from "../src/effects.js";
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
        const moded = setInstanceOverlay(look, 1, asset, { blend: mode });
        const kept = setInstanceOverlay(look, 1, asset);

        expect(moded.effects[0]?.params.mode).toBe(blendIndex(mode));
        expect(moded.effects[0]?.overlay).toEqual(asset);
        expect(kept.effects[0]?.params.mode).toBe(3);
      })
  );
});

const Share = Schema.Finite.check(Schema.isBetween({ maximum: 1, minimum: 0 }));

const shown = (key: number) =>
  EFFECT_PARAMS.overlay.flatMap((param) =>
    isParamShown(param, { key }) ? [param.key] : []
  );

describe("KEY GREEN", () => {
  it.effect.prop(
    "a look saved before KEY GREEN existed is still valid and keys nothing",
    {
      mode: Schema.Int.check(Schema.isBetween({ maximum: 7, minimum: 0 })),
      opacity: Share,
    },
    ({ mode, opacity }) =>
      Effect.sync(() => {
        const project = createProject({
          id: ProjectId.make("old-look"),
          name: "Old look",
        });

        const look = {
          effects: [
            {
              effectId: "overlay" as const,
              enabled: true,
              overlay: Option.some(AssetId.make("Film Burns/Burn05.mov")),
              params: { mode, opacity, speed: 1 },
              uid: 1,
            },
          ],
        };

        const saved = Result.getOrThrow(setLook(project, { look }));

        expect(saved.look.effects[0]?.params.key).toBe(KEY_OFF);
        expect(saved.look.effects[0]?.params.mode).toBe(mode);
      })
  );

  it.effect.prop(
    "picking a green-screen video turns the key on at NORMAL whatever its blend; any other video turns it off and takes its blend",
    { blend: BlendMode, greenScreen: Schema.Boolean, keyed: Schema.Boolean },
    ({ blend, greenScreen, keyed }) =>
      Effect.sync(() => {
        const look = lookFromSteps([
          {
            effectId: "overlay",
            params: { key: keyed ? KEY_GREEN : KEY_OFF, mode: 3 },
          },
        ]);

        const asset = Option.some(AssetId.make("MixedMedia/stroke_anim.mp4"));

        const picked = setInstanceOverlay(look, 1, asset, {
          blend,
          greenScreen,
        });

        const kept = setInstanceOverlay(look, 1, asset);

        expect(picked.effects[0]?.params.key).toBe(
          greenScreen ? KEY_GREEN : KEY_OFF
        );
        expect(picked.effects[0]?.params.mode).toBe(
          blendIndex(greenScreen ? "NORMAL" : blend)
        );
        expect(kept.effects[0]?.params.key).toBe(keyed ? KEY_GREEN : KEY_OFF);
      })
  );

  it.effect.prop(
    "a video is a green screen exactly when its green share reaches the threshold",
    { share: Share },
    ({ share }) =>
      Effect.sync(() => {
        expect(isGreenScreen(share)).toBe(share >= GREEN_SCREEN_SHARE);
        expect(isGreenScreen()).toBe(false);
      })
  );

  it.effect(
    "an overlay listing from a server without KEY GREEN still decodes, as not a green screen",
    () =>
      Effect.gen(function* decodesOldListing() {
        const summary = yield* Schema.decodeUnknownEffect(OverlaySummary)({
          blend: "SCREEN",
          folder: "Film Burns",
          id: "Film Burns/Burn05.mov",
          name: "Burn05.mov",
          preview: "none",
          transparent: false,
        });

        expect(summary.greenScreen).toBe(false);
      })
  );

  it("shows the key tuning only while the key is on", () => {
    expect(shown(KEY_OFF)).toEqual(["mode", "opacity", "speed", "key"]);
    expect(shown(KEY_GREEN)).toEqual([
      "mode",
      "opacity",
      "speed",
      "key",
      "similarity",
      "softness",
      "spill",
    ]);
  });
});
