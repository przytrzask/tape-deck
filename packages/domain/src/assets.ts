import { Schema } from "effect";

import { PreviewState } from "./footage.js";
import { AssetId } from "./ids.js";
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
