import { Schema } from "effect";

import { ClipId, PreviewState } from "./footage.js";
import { ProjectId, Revision } from "./ids.js";

export const JobId = Schema.String.check(Schema.isPattern(/^job-\d+$/u))
  .pipe(Schema.brand("JobId"))
  .annotate({
    description:
      "A job on this host, for example `job-3`. Ids start again at 1 when the server restarts",
  });

export type JobIdValue = typeof JobId.Type;

export const JobKind = Schema.Literals([
  "prepare",
  "thumbnails",
  "overlay",
  "music",
  "export",
]).annotate({
  description:
    "`prepare` makes a clip's preview copy; `thumbnails` makes the missing thumbnails of a trip; `overlay` makes an overlay video's preview copy; `music` makes a music track's browser copy; `export` renders a project to an MP4 (its subject is the project id). Each kind runs one job at a time",
});

export type JobKindValue = typeof JobKind.Type;

export const JobState = Schema.Literals([
  "queued",
  "running",
  "done",
  "failed",
  "cancelled",
]);

export type JobStateValue = typeof JobState.Type;

export const Job = Schema.Struct({
  id: JobId,
  kind: JobKind,
  message: Schema.optionalKey(Schema.String).annotate({
    description:
      "Why the job failed, or what a running job is waiting for (for example the footage folder)",
  }),
  progress: Schema.Finite.check(
    Schema.isBetween({ maximum: 1, minimum: 0 })
  ).annotate({ description: "From 0 to 1" }),
  state: JobState,
  subject: Schema.String.annotate({
    description:
      "What the job works on: a clip id, a trip id, an asset id or a project id",
  }),
});

export type JobValue = typeof Job.Type;

export const ClipPreview = Schema.Struct({
  clipId: ClipId,
  job: Schema.optionalKey(Job),
  preview: PreviewState,
  previewUrl: Schema.optionalKey(Schema.String),
});

export const JobProgress = Schema.TaggedStruct("JobProgress", { job: Job });

export const ProjectChanged = Schema.TaggedStruct("ProjectChanged", {
  projectId: ProjectId,
  revision: Revision,
}).annotate({
  description:
    "A project was saved at a new revision. Clients that hold an older revision fetch it with getProject",
});

export const VersionsChanged = Schema.TaggedStruct("VersionsChanged", {
  projectId: ProjectId,
}).annotate({
  description:
    "A version of a project was saved. Clients that show the versions list fetch it with listVersions",
});

export const ServerEvent = Schema.Union([
  JobProgress,
  ProjectChanged,
  VersionsChanged,
]).annotate({
  description: "One message on `GET /events` (server-sent events)",
});

export type ServerEventValue = typeof ServerEvent.Type;
