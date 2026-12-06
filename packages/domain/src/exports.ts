import { Schema } from "effect";

import { Micros, ProjectId } from "./ids.js";
import { frameIndexAt } from "./plan.js";
import type { AspectValue } from "./plan.js";
import { Fps } from "./project.js";
import type { Resolution, SettingsValue } from "./project.js";
import { VersionId } from "./versions.js";

export interface FrameSize {
  readonly height: number;
  readonly width: number;
}

export const EXPORT_SIZES: Readonly<
  Record<typeof Resolution.Type, Readonly<Record<AspectValue, FrameSize>>>
> = {
  "1080p": {
    "16:9": { height: 1080, width: 1920 },
    "4:3": { height: 1080, width: 1440 },
    "9:16": { height: 1920, width: 1080 },
  },
  "4K": {
    "16:9": { height: 2160, width: 3840 },
    "4:3": { height: 2160, width: 2880 },
    "9:16": { height: 3840, width: 2160 },
  },
};

export const exportSize = (settings: SettingsValue): FrameSize =>
  EXPORT_SIZES[settings.resolution][settings.aspect];

export const filmFrames = (durationUs: number, fps: number) =>
  durationUs <= 0 ? 0 : frameIndexAt(fps, durationUs - 1) + 1;

export const AUDIO_RATE = 48_000;

export const filmSamples = (frames: number, fps: number) =>
  Math.round((frames * AUDIO_RATE) / fps);

export const EXPORT_NAME =
  /^(?<project>[a-z0-9-]+)-v(?<number>[1-9]\d*)\.mp4$/u;

export const exportFileName = (projectId: string, exportNumber: number) =>
  `${projectId}-v${exportNumber}.mp4`;

export const exportNumberOf = (name: string) => {
  const found = EXPORT_NAME.exec(name)?.groups?.number;

  return found === undefined ? Number.NaN : Number(found);
};

export const ExportSummary = Schema.Struct({
  file: Schema.String.annotate({
    description: "Where the MP4 is on the host, for agents that run on it",
  }),
  filmUs: Micros.annotate({ description: "Film length" }),
  fps: Fps,
  frames: Schema.Int.annotate({ description: "Video frames in the file" }),
  height: Schema.Int,
  name: Schema.String.annotate({
    description: "The file name, for example `laax-2026-v2.mp4`",
  }),
  number: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  projectId: ProjectId,
  savedAt: Schema.DateTimeUtc,
  seconds: Schema.Finite.annotate({
    description: "How long the export took on the host, in seconds",
  }),
  sizeBytes: Schema.Int,
  url: Schema.String.annotate({
    description: "Where the MP4 is served, under /media/exports/",
  }),
  versionId: VersionId.annotate({
    description: "The version saved with the export (`exported vN`)",
  }),
  width: Schema.Int,
}).annotate({
  description:
    "One finished export of a project: an H.264 + AAC MP4 kept with the project",
});

export type ExportSummaryValue = typeof ExportSummary.Type;

export const exportedLabel = (exportNumber: number) =>
  `exported v${exportNumber}`;

export const FILM_CHUNK_PATH = "/__film/chunk";

export const FILM_FRAMES_PATH = "/__film/frames";
