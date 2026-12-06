import { Effect, Schema } from "effect";

import { BlendMode } from "./effects.js";
import type { BlendModeValue } from "./effects.js";
import { PreviewState } from "./footage.js";
import { AssetId, Micros } from "./ids.js";
import { Job } from "./jobs.js";

export const OverlaySummary = Schema.Struct({
  blend: BlendMode.annotate({
    description:
      "The blend mode this video is made for, from its file name (`_HardLight`, `_Multiply`, `_Overlay`, `_Lighten`, `_Alpha_Normal`); videos with transparency and green-screen videos get NORMAL; without a hint, burns, flashes, leaks and dark (light-on-black) videos get SCREEN and bright ones MULTIPLY (measured on the thumbnail). Set it as the layer's `mode` param (the index in BLEND)",
  }),
  folder: Schema.String.annotate({
    description: "The folder inside the asset folder that holds the video",
  }),
  greenScreen: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false))
  ).annotate({
    description:
      "The video is a green-screen element (much of its thumbnail is screen green), made to be keyed. Set the layer's `key` param to 1 (KEY GREEN) and its `mode` to NORMAL (6), so the green turns transparent instead of washing the film green",
  }),
  id: AssetId,
  name: Schema.String,
  preview: PreviewState,
  previewUrl: Schema.optionalKey(Schema.String),
  thumbnailUrl: Schema.optionalKey(Schema.String).annotate({
    description:
      "A still from the middle of the video, once it is made. listOverlays makes the missing ones in a `thumbnails` job",
  }),
  transparent: Schema.Boolean.annotate({
    description:
      "The video has its own transparency (alpha), so the footage shows through its holes",
  }),
}).annotate({
  description:
    "An overlay video from the asset folder. Its browser copy (H.264, or VP9 with alpha for transparent videos) is made the first time a look uses it",
});

export type OverlaySummaryValue = typeof OverlaySummary.Type;

export const OverlayPreview = Schema.Struct({
  assetId: AssetId,
  job: Schema.optionalKey(Job),
  preview: PreviewState,
  previewUrl: Schema.optionalKey(Schema.String),
});

export const MusicSummary = Schema.Struct({
  durationUs: Micros.annotate({ description: "The track's length" }),
  folder: Schema.String.annotate({
    description: "The folder inside the asset folder that holds the track",
  }),
  id: AssetId,
  instrumental: Schema.Boolean,
  name: Schema.String,
  preview: PreviewState,
  previewUrl: Schema.optionalKey(Schema.String),
  title: Schema.String.annotate({
    description:
      "A readable name from the file name, for example `ElleAzar · Reborn (instrumental)`",
  }),
}).annotate({
  description:
    "An audio file in the asset folder that can be the film's music. Its preview copy for the browser is made the first time a project uses it",
});

export type MusicSummaryValue = typeof MusicSummary.Type;

export const MusicPreview = Schema.Struct({
  assetId: AssetId,
  durationUs: Schema.optionalKey(Micros),
  job: Schema.optionalKey(Job),
  preview: PreviewState,
  previewUrl: Schema.optionalKey(Schema.String),
  title: Schema.String,
});

export type MusicPreviewValue = typeof MusicPreview.Type;

const INSTRUMENTAL = /[_\s-]*instrumental$/iu;

export const isInstrumental = (name: string) =>
  INSTRUMENTAL.test(name.replace(/\.[^.]+$/u, ""));

export const musicTitle = (assetId: string) => {
  const file = assetId.split("/").at(-1) ?? assetId;
  const base = file.replace(/\.[^.]+$/u, "");
  const instrumental = INSTRUMENTAL.test(base);

  const words = base
    .replace(INSTRUMENTAL, "")
    .replace(/^\d+[_\s-]+/u, "")
    .split(/[_]+/u)
    .map((word) => word.trim())
    .filter((word) => word !== "");

  const [artist, ...rest] = words;
  let name = artist ?? base;

  if (artist !== undefined && rest.length > 0) {
    name = `${artist} · ${rest.map((word) => word.replaceAll(/(?<=[a-z])(?=[A-Z])/gu, " ")).join(" ")}`;
  }

  return instrumental ? `${name} (instrumental)` : name;
};

const HINTS: readonly (readonly [RegExp, BlendModeValue])[] = [
  [/(?:^|[_\s-])alpha(?:[_\s-]?normal)?(?=$|[_\s-])/iu, "NORMAL"],
  [/(?:^|[_\s-])hard[_\s-]?light(?=$|[_\s-])/iu, "HARD LIGHT"],
  [/(?:^|[_\s-])soft[_\s-]?light(?=$|[_\s-])/iu, "SOFT LIGHT"],
  [/(?:^|[_\s-])multiply(?=$|[_\s-])/iu, "MULTIPLY"],
  [/(?:^|[_\s-])overlay(?=$|[_\s-])/iu, "OVERLAY"],
  [/(?:^|[_\s-])lighten(?=$|[_\s-])/iu, "LIGHTEN"],
  [/(?:^|[_\s-])screen(?=$|[_\s-])/iu, "SCREEN"],
  [/(?:^|[_\s-])add(?=$|[_\s-])/iu, "ADD"],
];

const VIGNETTE = /vignette/iu;

const LIGHT_MATERIAL = /burn|flash|leak|flare/iu;

export const BRIGHT_OVERLAY = 0.5;

export const GREEN_SCREEN_SHARE = 0.1;

export const isGreenScreen = (greenShare?: number) =>
  greenShare !== undefined && greenShare >= GREEN_SCREEN_SHARE;

export const blendHint = (
  assetId: string,
  brightness?: number
): BlendModeValue => {
  const file = assetId.split("/").at(-1) ?? assetId;
  const base = file.replace(/\.[^.]+$/u, "");
  const hinted = HINTS.find(([pattern]) => pattern.test(base));

  if (hinted !== undefined) {
    return hinted[1];
  }

  if (VIGNETTE.test(assetId)) {
    return "MULTIPLY";
  }

  return !LIGHT_MATERIAL.test(file) &&
    brightness !== undefined &&
    brightness >= BRIGHT_OVERLAY
    ? "MULTIPLY"
    : "SCREEN";
};
