import { Schema } from "effect";

import { PreviewState } from "./footage.js";
import { AssetId, Micros } from "./ids.js";
import { Job } from "./jobs.js";

export const OverlaySummary = Schema.Struct({
  folder: Schema.String.annotate({
    description: "The folder inside the asset folder that holds the video",
  }),
  id: AssetId,
  name: Schema.String,
  preview: PreviewState,
  previewUrl: Schema.optionalKey(Schema.String),
}).annotate({
  description:
    "An overlay video from the asset folder. Its preview copy is made the first time a look uses it",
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
