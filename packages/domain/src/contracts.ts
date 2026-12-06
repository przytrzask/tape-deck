import { defineContract } from "@tape-deck/capability/contract";
import { Schema } from "effect";

import { ClipNotFound } from "./errors/clip-not-found.js";
import { ClipUnreadable } from "./errors/clip-unreadable.js";
import { DataFolderFailed } from "./errors/data-folder-failed.js";
import { FootageUnavailable } from "./errors/footage-unavailable.js";
import { JobNotFound } from "./errors/job-not-found.js";
import { TripNotFound } from "./errors/trip-not-found.js";
import {
  Camera,
  ClipId,
  ClipThumbnails,
  ClockFixInput,
  TripClips,
  TripClock,
  TripId,
  TripSummary,
} from "./footage.js";
import { ProjectId, Revision } from "./ids.js";
import { ClipPreview, Job, JobId } from "./jobs.js";

export const ProjectSummary = Schema.Struct({
  id: ProjectId,
  name: Schema.String,
  revision: Revision,
});

export class ProjectUnreadable extends Schema.TaggedError<
  ProjectUnreadable,
  { readonly brand: unique symbol }
>()("ProjectUnreadable", {
  file: Schema.String,
  message: Schema.String,
}) {}

export const listProjectsContract = defineContract("listProjects", {
  annotations: { idempotent: true, readOnly: true },
  description:
    "List the saved film projects on this host, sorted by name. Each entry has the project id, its name and its revision.",
  failure: ProjectUnreadable,
  input: Schema.Struct({}),
  output: Schema.Array(ProjectSummary),
});

const FOOTAGE_FIX =
  "Fix: mount the footage folder or set TAPEDECK_FOOTAGE_DIR, then try again.";

export const listTripsContract = defineContract("listTrips", {
  annotations: { idempotent: true, readOnly: true },
  description: `List the trips (folders) in the footage folder, sorted by name. Fails with FootageUnavailable when the folder is missing. ${FOOTAGE_FIX}`,
  failure: Schema.Union([FootageUnavailable, DataFolderFailed]),
  input: Schema.Struct({}),
  output: Schema.Array(TripSummary),
});

export const listClipsContract = defineContract("listClips", {
  annotations: { idempotent: true, readOnly: true },
  description:
    "List every clip of a trip, oldest first, with its length, displayed size, orientation, camera, HDR flag, corrected shooting time, thumbnails and preview state. The first call probes each file (a few seconds per dozen clips); later calls answer from the cache. Missing thumbnails are made in a background `thumbnails` job.",
  failure: Schema.Union([FootageUnavailable, TripNotFound, DataFolderFailed]),
  input: Schema.Struct({ trip: TripId }),
  output: TripClips,
});

export const setClockFixContract = defineContract("setClockFix", {
  annotations: { idempotent: true },
  description:
    "Correct one camera's clock for a whole trip: shift its clips by `shiftUs`, or set the real start of its first clip. `Clear` removes the fix. `listClips` and the date stamp use the corrected time.",
  failure: Schema.Union([FootageUnavailable, TripNotFound, DataFolderFailed]),
  input: Schema.Struct({ camera: Camera, fix: ClockFixInput, trip: TripId }),
  output: TripClock,
});

export const getClipThumbnailsContract = defineContract("getClipThumbnails", {
  annotations: { idempotent: true, readOnly: true },
  description:
    "Make a clip's three thumbnails (15, 50 and 85 % in) if they are missing, and return their URLs under /media/.",
  failure: Schema.Union([
    FootageUnavailable,
    ClipNotFound,
    ClipUnreadable,
    DataFolderFailed,
  ]),
  input: Schema.Struct({ clipId: ClipId }),
  output: ClipThumbnails,
});

export const prepareClipContract = defineContract("prepareClip", {
  annotations: { idempotent: true },
  description:
    "Make the clip's preview copy (1280 px H.264, the right way up) in a background `prepare` job, unless it is ready or already being made. Returns the preview state, its URL when ready, and the job. Follow the job with getJob or GET /events.",
  failure: Schema.Union([
    FootageUnavailable,
    ClipNotFound,
    ClipUnreadable,
    DataFolderFailed,
  ]),
  input: Schema.Struct({ clipId: ClipId }),
  output: ClipPreview,
});

export const getJobContract = defineContract("getJob", {
  annotations: { idempotent: true, readOnly: true },
  description:
    "Read a job's state and progress (0 to 1). Jobs live in memory, so a restart forgets them.",
  failure: JobNotFound,
  input: Schema.Struct({ jobId: JobId }),
  output: Job,
});

export const cancelJobContract = defineContract("cancelJob", {
  annotations: { idempotent: true },
  description:
    "Cancel a queued or running job. A running ffmpeg is stopped and its partial output removed. A finished job is returned unchanged.",
  failure: JobNotFound,
  input: Schema.Struct({ jobId: JobId }),
  output: Job,
});

export const contracts = [
  listProjectsContract,
  listTripsContract,
  listClipsContract,
  setClockFixContract,
  getClipThumbnailsContract,
  prepareClipContract,
  getJobContract,
  cancelJobContract,
] as const;
