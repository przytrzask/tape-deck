import { defineContract } from "@tape-deck/capability/contract";
import { Schema } from "effect";

import { OverlaySummary } from "./assets.js";
import { EffectId } from "./effects.js";
import { AssetNotFound } from "./errors/asset-not-found.js";
import { AssetsUnavailable } from "./errors/assets-unavailable.js";
import { ClipNotFound } from "./errors/clip-not-found.js";
import { ClipUnreadable } from "./errors/clip-unreadable.js";
import { DataFolderFailed } from "./errors/data-folder-failed.js";
import { EditRejected } from "./errors/edit-rejected.js";
import { FootageUnavailable } from "./errors/footage-unavailable.js";
import { JobNotFound } from "./errors/job-not-found.js";
import { ProjectExists } from "./errors/project-exists.js";
import { ProjectNotFound } from "./errors/project-not-found.js";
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
import { AssetId, ProjectId, Revision } from "./ids.js";
import { ClipPreview, Job, JobId } from "./jobs.js";
import { Look } from "./look.js";
import { PresetName } from "./presets.js";
import { ProjectSnapshot, Settings, TimelineClipId } from "./project.js";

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

const PROJECT_FIX = "Fix: call listProjects for the project ids on this host.";

const projectFailures = [
  ProjectNotFound,
  ProjectUnreadable,
  DataFolderFailed,
] as const;

const editFailure = Schema.Union([...projectFailures, EditRejected]);

const lookEditFailure = Schema.Union([
  ...projectFailures,
  EditRejected,
  AssetNotFound,
]);

const projectInput = <Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.Struct({ projectId: ProjectId, ...fields });

export const createProjectContract = defineContract("createProject", {
  description:
    "Create an empty film project. Its id is a slug of the name unless `id` is given. Settings default to 16:9, fill framing, 1080p and 30 fps. Fails with ProjectExists when the id is taken.",
  failure: Schema.Union([ProjectExists, DataFolderFailed]),
  input: Schema.Struct({
    id: Schema.optionalKey(ProjectId),
    name: Schema.Trimmed.check(Schema.isNonEmpty()).annotate({
      description: "The film's name, for example `LAAX 2026`",
    }),
    settings: Schema.optionalKey(Settings),
  }),
  output: ProjectSnapshot,
});

export const getProjectContract = defineContract("getProject", {
  annotations: { idempotent: true, readOnly: true },
  description: `Read a project as saved: its clips, look, settings and revision, with the preview state of each footage clip it uses. ${PROJECT_FIX}`,
  failure: Schema.Union([...projectFailures]),
  input: projectInput({}),
  output: ProjectSnapshot,
});

export const addClipContract = defineContract("addClip", {
  description:
    "Put a footage clip on the project's timeline at full length, at the end or at index `at`, and start making its preview copy. The same clip can be added more than once.",
  failure: Schema.Union([
    ...projectFailures,
    EditRejected,
    FootageUnavailable,
    ClipNotFound,
    ClipUnreadable,
  ]),
  input: projectInput({
    at: Schema.optionalKey(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
        description: "Timeline index to insert at; leave out to append",
      })
    ),
    clipId: ClipId,
  }),
  output: ProjectSnapshot,
});

export const removeClipContract = defineContract("removeClip", {
  description: "Take one clip off the project's timeline.",
  failure: editFailure,
  input: projectInput({ timelineClipId: TimelineClipId }),
  output: ProjectSnapshot,
});

export const setLookContract = defineContract("setLook", {
  description:
    "Replace the film's look (the effect chain every clip uses) in one step. Every `uid` must be unique in the project and every param must be in its range; missing params get their defaults. Overlay videos it names start preparing.",
  failure: lookEditFailure,
  input: projectInput({ look: Look }),
  output: ProjectSnapshot,
});

export const toggleEffectContract = defineContract("toggleEffect", {
  description:
    "Click an effect in the rack: an effect already in the film's look is removed, one not in it is added with default params. `overlay` (OVERLAY LAYER) always adds another layer, playing the `overlay` asset if given.",
  failure: lookEditFailure,
  input: projectInput({
    effectId: EffectId,
    overlay: Schema.optionalKey(AssetId),
  }),
  output: ProjectSnapshot,
});

export const setEffectParamContract = defineContract("setEffectParam", {
  description:
    "Set one slider or select of one effect, found by its `uid`. Selects take the option index.",
  failure: editFailure,
  input: projectInput({
    key: Schema.String,
    uid: Schema.Int,
    value: Schema.Finite,
  }),
  output: ProjectSnapshot,
});

export const applyPresetContract = defineContract("applyPreset", {
  description:
    "Replace the film's look with a built-in look such as `CAMCORDER '94`. Overlay videos it uses start preparing.",
  failure: lookEditFailure,
  input: projectInput({ preset: PresetName }),
  output: ProjectSnapshot,
});

export const listOverlaysContract = defineContract("listOverlays", {
  annotations: { idempotent: true, readOnly: true },
  description:
    "List the overlay videos in the asset folder, sorted by path, with each one's preview state. Use an id as the `overlay` of an OVERLAY LAYER. Fails with AssetsUnavailable when TAPEDECK_ASSETS_DIR is missing or not mounted.",
  failure: Schema.Union([AssetsUnavailable, DataFolderFailed]),
  input: Schema.Struct({}),
  output: Schema.Array(OverlaySummary),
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
  createProjectContract,
  getProjectContract,
  addClipContract,
  removeClipContract,
  setLookContract,
  toggleEffectContract,
  setEffectParamContract,
  applyPresetContract,
  listOverlaysContract,
] as const;
