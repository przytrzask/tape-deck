import { Schema } from "effect";

import { Micros, ProjectId, Revision } from "./ids.js";
import { Project } from "./project.js";

export const VersionId = Schema.String.check(
  Schema.isPattern(/^\d{4,}(?:-[a-z0-9]+)*$/u)
)
  .pipe(Schema.brand("VersionId"))
  .annotate({
    description:
      "A saved version: its number and a slug of its label, for example `0001-agent-first-cut`",
  });

export type VersionIdValue = typeof VersionId.Type;

export const VersionLabel = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(120)
).annotate({
  description:
    "What the version is, for example `agent: first cut` or `before the music`",
});

export const VersionSummary = Schema.Struct({
  clips: Schema.Int.annotate({ description: "Clips on the timeline" }),
  filmUs: Micros.annotate({ description: "Film length" }),
  id: VersionId,
  label: VersionLabel,
  number: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  projectId: ProjectId,
  revision: Revision.annotate({
    description: "The project revision the version was saved from",
  }),
  savedAt: Schema.DateTimeUtc,
}).annotate({
  description: "One saved version of a project (a full snapshot on the host)",
});

export type VersionSummaryValue = typeof VersionSummary.Type;

export const Version = Schema.Struct({
  project: Project,
  summary: VersionSummary,
}).annotate({ description: "A saved version with the project it holds" });

export type VersionValue = typeof Version.Type;

const SLUG_LIMIT = 48;

export const versionSlug = (label: string) =>
  label
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "")
    .slice(0, SLUG_LIMIT)
    .replaceAll(/-+$/gu, "");

export const versionIdOf = (versionNumber: number, label: string) => {
  const slug = versionSlug(label);
  const prefix = String(versionNumber).padStart(4, "0");

  return VersionId.make(slug === "" ? prefix : `${prefix}-${slug}`);
};

const isVersionId = Schema.is(VersionId);

export const versionNumberOf = (versionId: string) =>
  isVersionId(versionId)
    ? Math.trunc(Number(versionId.split("-")[0]))
    : Number.NaN;

export const Still = Schema.Struct({
  file: Schema.String.annotate({
    description:
      "Where the JPEG is on the host, for agents that run on the host",
  }),
  height: Schema.Int,
  jpeg: Schema.String.annotate({
    description: "The JPEG itself, base64-encoded",
  }),
  projectId: ProjectId,
  revision: Revision,
  tUs: Micros.annotate({ description: "The film time of the still" }),
  url: Schema.String.annotate({
    description: "Where the JPEG is served, under /media/stills/",
  }),
  versionId: Schema.optionalKey(VersionId),
  width: Schema.Int,
}).annotate({
  description:
    "One frame of the film with its look, rendered on the host the way an export will render it",
});

export type StillValue = typeof Still.Type;
