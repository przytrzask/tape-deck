import { Schema } from "effect";

import { ClipId, PreviewState } from "./footage.js";

export const JobId = Schema.String.check(Schema.isPattern(/^job-\d+$/u))
  .pipe(Schema.brand("JobId"))
  .annotate({
    description:
      "A job on this host, for example `job-3`. Ids start again at 1 when the server restarts",
  });

export type JobIdValue = typeof JobId.Type;

export const JobKind = Schema.Literals(["prepare", "thumbnails"]).annotate({
  description:
    "`prepare` makes a clip's preview copy; `thumbnails` makes the missing thumbnails of a trip. Each kind runs one job at a time",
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
    description: "Why the job failed, when it did",
  }),
  progress: Schema.Finite.check(
    Schema.isBetween({ maximum: 1, minimum: 0 })
  ).annotate({ description: "From 0 to 1" }),
  state: JobState,
  subject: Schema.String.annotate({
    description: "What the job works on: a clip id or a trip id",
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

export const ServerEvent = Schema.Union([JobProgress]).annotate({
  description: "One message on `GET /events` (server-sent events)",
});

export type ServerEventValue = typeof ServerEvent.Type;
