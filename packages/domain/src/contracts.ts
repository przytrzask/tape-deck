import { defineContract } from "@tape-deck/capability/contract";
import { Schema } from "effect";

import { MusicSummary, OverlaySummary } from "./assets.js";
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
import { RenderFailed } from "./errors/render-failed.js";
import { TripNotFound } from "./errors/trip-not-found.js";
import { VersionNotFound } from "./errors/version-not-found.js";
import { ExportSummary } from "./exports.js";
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
import { AssetId, Micros, ProjectId, Revision } from "./ids.js";
import { ClipPreview, Job, JobId } from "./jobs.js";
import { Look } from "./look.js";
import { Aspect, Framing, Transition } from "./plan.js";
import { PresetName } from "./presets.js";
import {
  Fps,
  Gain,
  ProjectSnapshot,
  Resolution,
  Settings,
  TimelineClipId,
} from "./project.js";
import {
  MIN_TITLE_US,
  TitleAnimationUs,
  TitleFont,
  TitleId,
  TitleLayer,
  TitlePosition,
  TitleSize,
  TitleStyle,
  TitleText,
} from "./titles.js";
import { Still, VersionId, VersionLabel, VersionSummary } from "./versions.js";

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
    "Click an effect in the rack: an effect already in the film's look is removed, one not in it is added with default params. `overlay` (OVERLAY LAYER) always adds another layer, playing the `overlay` asset if given, with the blend mode its file name suggests (`_HardLight`, `_Multiply`, `_Overlay`, `_Lighten`, `_Alpha_Normal`; SCREEN without a hint) and KEY GREEN off. A file name cannot tell a green-screen video: take `mode` and `greenScreen` from listOverlays and set `mode` 6 (NORMAL) and `key` 1 for those.",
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

const sourceEditFailure = Schema.Union([
  ...projectFailures,
  EditRejected,
  FootageUnavailable,
  ClipNotFound,
  ClipUnreadable,
]);

export const trimClipContract = defineContract("trimClip", {
  description:
    "Trim one timeline clip: it plays its footage from `inUs` to `outUs` (microseconds into the footage clip, not film time). Both snap to the nearest frame of the footage, stay inside it, and keep at least one frame.",
  failure: sourceEditFailure,
  input: projectInput({
    inUs: Micros,
    outUs: Micros,
    timelineClipId: TimelineClipId,
  }),
  output: ProjectSnapshot,
});

export const splitClipContract = defineContract("splitClip", {
  description:
    "Split one timeline clip in two at `atUs` (microseconds into the footage clip, snapped to its nearest frame). Both parts get new ids and keep the clip's look and sound; an OWN LOOK is copied with new uids. The second part keeps the clip's transition into the next clip, and the new cut between the parts uses the film's default transition.",
  failure: sourceEditFailure,
  input: projectInput({ atUs: Micros, timelineClipId: TimelineClipId }),
  output: ProjectSnapshot,
});

export const moveClipContract = defineContract("moveClip", {
  description:
    "Move one timeline clip so that it ends up at index `toIndex` (0 is the first clip).",
  failure: editFailure,
  input: projectInput({
    timelineClipId: TimelineClipId,
    toIndex: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
  output: ProjectSnapshot,
});

export const setClipLookContract = defineContract("setClipLook", {
  description:
    "Give one timeline clip its own look (OWN LOOK), or pass `look: null` to return it to the film's look. Every `uid` must be unique in the whole project: start a copy of the film look at the next free uid. Overlay videos it names start preparing.",
  failure: lookEditFailure,
  input: projectInput({
    look: Schema.NullOr(Look),
    timelineClipId: TimelineClipId,
  }),
  output: ProjectSnapshot,
});

export const setSoundContract = defineContract("setSound", {
  description:
    "Set a sound level (0 silent, 1 as recorded, up to 2). Without `timelineClipId` it sets the film's clip sound, which plays under the music. With it, it sets that clip's own level; `gain: null` returns the clip to the film's level.",
  failure: editFailure,
  input: projectInput({
    gain: Schema.NullOr(Gain),
    timelineClipId: Schema.optionalKey(TimelineClipId),
  }),
  output: ProjectSnapshot,
});

export const setTransitionContract = defineContract("setTransition", {
  description:
    "Set a tape transition: `CUT`, `FADE` (0.5 s to black and 0.5 s back), `TRACKING_GLITCH` (the picture tears and rolls into the next clip for 0.5 s) or `STATIC` (4 frames of snow). Without `timelineClipId` it sets the film's default, used at every cut whose clip has none. With it, it sets the cut after that clip; `transition: null` returns that cut to the film's default. Transitions sit on the cut and never change the film's length; a window is shortened to half of a short clip.",
  failure: editFailure,
  input: projectInput({
    timelineClipId: Schema.optionalKey(TimelineClipId),
    transition: Schema.NullOr(Transition),
  }),
  output: ProjectSnapshot,
});

export const setMusicContract = defineContract("setMusic", {
  description:
    "Set the film's one music track: an audio file from listMusic, played from the film's start under `gain` (1 as recorded, up to 2). Clip sound plays under it at the film's clip sound level. Music longer than the film fades out at the film's end; shorter music fades out at its own end and the rest plays with clip sound only. `assetId: null` removes the music. Leaving out `gain` keeps the current level (1 for a new track). Its browser preview copy starts preparing.",
  failure: lookEditFailure,
  input: projectInput({
    assetId: Schema.NullOr(AssetId),
    gain: Schema.optionalKey(Gain),
  }),
  output: ProjectSnapshot,
});

export const setSettingsContract = defineContract("setSettings", {
  description:
    "Change the film's settings: aspect (16:9, 4:3, 9:16), framing of clips that do not fit (fill crops, fit adds bars), export resolution and frame rate. Fields left out keep their value. Cuts stay where they are when the frame rate changes.",
  failure: editFailure,
  input: projectInput({
    aspect: Schema.optionalKey(Aspect),
    fps: Schema.optionalKey(Fps),
    framing: Schema.optionalKey(Framing),
    resolution: Schema.optionalKey(Resolution),
  }),
  output: ProjectSnapshot,
});

const titleLookFields = {
  font: Schema.optionalKey(TitleFont),
  inUs: Schema.optionalKey(TitleAnimationUs),
  layer: Schema.optionalKey(TitleLayer),
  outUs: Schema.optionalKey(TitleAnimationUs),
  position: Schema.optionalKey(TitlePosition),
  size: Schema.optionalKey(TitleSize),
  style: Schema.optionalKey(TitleStyle),
};

const TITLE_TIME =
  "Times are film time in microseconds (every project snapshot's `timeline.durationUs` is the film's length); a title must lie inside the film and last at least " +
  `${MIN_TITLE_US / 1_000_000} s.`;

export const addTitleContract = defineContract("addTitle", {
  description: `Add a title to the film's TITLES lane: white text with a soft shadow from \`startUs\` to \`endUs\`, independent of the clips under it. For example "add a title 'LAAX 2026' for the first 3 s" is \`{ text: "LAAX 2026", startUs: 0, endUs: 3000000 }\`. ${TITLE_TIME} Left-out fields get the defaults: style FLICKER, font CAMCORDER, size M, position CENTRE, layer UNDER (the tape look works on the text), 0.6 s in and 0.6 s out. The new title is the last one in \`titles\`, with the next free id. One undo step.`,
  failure: editFailure,
  input: projectInput({
    ...titleLookFields,
    endUs: Micros,
    startUs: Micros,
    text: TitleText,
  }),
  output: ProjectSnapshot,
});

export const updateTitleContract = defineContract("updateTitle", {
  description:
    "Change one title's words or look: send only the fields to change (text, style, font, size, position, layer, inUs, outUs). Its time on the film stays; use moveTitle for that. One undo step.",
  failure: editFailure,
  input: projectInput({
    ...titleLookFields,
    text: Schema.optionalKey(TitleText),
    titleId: TitleId,
  }),
  output: ProjectSnapshot,
});

export const moveTitleContract = defineContract("moveTitle", {
  description: `Move or retime one title: it then shows from \`startUs\` to \`endUs\`. ${TITLE_TIME} Changing the frame rate never moves titles. One undo step.`,
  failure: editFailure,
  input: projectInput({ endUs: Micros, startUs: Micros, titleId: TitleId }),
  output: ProjectSnapshot,
});

export const removeTitleContract = defineContract("removeTitle", {
  description: "Take one title off the film. One undo step.",
  failure: editFailure,
  input: projectInput({ titleId: TitleId }),
  output: ProjectSnapshot,
});

export const undoContract = defineContract("undo", {
  description:
    "Undo the project's last edit, whoever made it (the browser or an agent). The host keeps the last 100 edits per project in memory, so a restart clears them; `history` in the snapshot says how many steps undo and redo have.",
  failure: editFailure,
  input: projectInput({}),
  output: ProjectSnapshot,
});

export const redoContract = defineContract("redo", {
  description:
    "Redo the edit the last `undo` took back. Any other edit clears what redo can bring back.",
  failure: editFailure,
  input: projectInput({}),
  output: ProjectSnapshot,
});

export const listOverlaysContract = defineContract("listOverlays", {
  annotations: { idempotent: true, readOnly: true },
  description:
    "List the overlay videos in the asset folder, sorted by path, each byte-identical copy once, with each one's preview state, suggested blend mode, transparency, green-screen flag and thumbnail. Use an id as the `overlay` of an OVERLAY LAYER and its `blend` as the layer's `mode`; for a `greenScreen` video also set the layer's `key` param to 1 (KEY GREEN), so its green turns transparent. Missing thumbnails start a `thumbnails` job. Fails with AssetsUnavailable when TAPEDECK_ASSETS_DIR is missing or not mounted.",
  failure: Schema.Union([AssetsUnavailable, DataFolderFailed]),
  input: Schema.Struct({}),
  output: Schema.Array(OverlaySummary),
});

export const listMusicContract = defineContract("listMusic", {
  annotations: { idempotent: true, readOnly: true },
  description:
    "List the audio files in the asset folder that can be the film's music (today the ElleAzar songs, each with an instrumental version), sorted by path, with each one's length and a readable title. Sound effects (folders named SFX) are left out. Use an id with setMusic. Fails with AssetsUnavailable when TAPEDECK_ASSETS_DIR is missing or not mounted.",
  failure: Schema.Union([AssetsUnavailable, DataFolderFailed]),
  input: Schema.Struct({}),
  output: Schema.Array(MusicSummary),
});

export const listVersionsContract = defineContract("listVersions", {
  annotations: { idempotent: true, readOnly: true },
  description:
    "List a project's saved versions, newest first. A version is kept when an agent calls saveVersion, when an agent's MCP session ends with edits it did not save, before every restore, and with every export (`exported vN`).",
  failure: Schema.Union([...projectFailures]),
  input: projectInput({}),
  output: Schema.Array(VersionSummary),
});

export const saveVersionContract = defineContract("saveVersion", {
  description:
    "Save the project as it is now as a new version with a label, for example `agent: first cut`. Agents call it when they finish a change, so the user can go back to it.",
  failure: Schema.Union([...projectFailures]),
  input: projectInput({ label: VersionLabel }),
  output: VersionSummary,
});

export const restoreVersionContract = defineContract("restoreVersion", {
  annotations: { destructive: true },
  description:
    "Go back to a saved version. The state it replaces is saved as a version first (`before restoring …`), and the restore is one edit, so `undo` takes it back too.",
  failure: Schema.Union([...projectFailures, VersionNotFound]),
  input: projectInput({ versionId: VersionId }),
  output: ProjectSnapshot,
});

export const getStillContract = defineContract("getStill", {
  annotations: { idempotent: true, readOnly: true },
  description:
    "Render one frame of the film at `tUs` (film time in microseconds) with its looks, on the host, the way an export renders it, and return it as a JPEG (inline, as a file on the host and as a URL under /media/stills/). Use it to check a look on snow, faces or night shots before exporting; every project snapshot's `timeline` gives each clip's `startUs`/`endUs` in film time. `versionId` renders a saved version instead of the current project; `width` sets the size of the long edge (default 1280). Missing preview copies are made first, which can take a minute.",
  failure: Schema.Union([...projectFailures, VersionNotFound, RenderFailed]),
  input: projectInput({
    tUs: Micros,
    versionId: Schema.optionalKey(VersionId),
    width: Schema.optionalKey(
      Schema.Int.check(
        Schema.isGreaterThanOrEqualTo(64),
        Schema.isLessThanOrEqualTo(3840)
      ).annotate({ description: "Long edge in pixels, 64 to 3840" })
    ),
  }),
  output: Still,
});

export const startExportContract = defineContract("startExport", {
  description:
    "Export the film to an MP4 (H.264 + AAC) on the host, at the project's resolution, aspect and frame rate, from the original footage. Runs as a background `export` job: export copies of the clips (0–20 %), frame-exact render with the looks (20–90 %), clip sound mix (90–100 %). One export runs at a time; another project's export waits in the queue, and asking again for a project that is already exporting returns its job. When the footage folder is not mounted the job waits and retries, with the reason in its `message`. When it is done, the file is listed by listExports and a version `exported vN` is saved. `versionId` exports a saved version instead of the current project. Follow the job with getJob or GET /events; cancelJob stops it and removes its temporary files.",
  failure: Schema.Union([...projectFailures, VersionNotFound, RenderFailed]),
  input: projectInput({ versionId: Schema.optionalKey(VersionId) }),
  output: Job,
});

export const listExportsContract = defineContract("listExports", {
  annotations: { idempotent: true, readOnly: true },
  description:
    "List a project's finished exports, newest first: the MP4 on the host, its URL under /media/exports/, size, frames and the version saved with it.",
  failure: Schema.Union([...projectFailures]),
  input: projectInput({}),
  output: Schema.Array(ExportSummary),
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
  trimClipContract,
  splitClipContract,
  moveClipContract,
  setClipLookContract,
  setSoundContract,
  setTransitionContract,
  setMusicContract,
  setSettingsContract,
  addTitleContract,
  updateTitleContract,
  moveTitleContract,
  removeTitleContract,
  undoContract,
  redoContract,
  listOverlaysContract,
  listMusicContract,
  listVersionsContract,
  saveVersionContract,
  restoreVersionContract,
  getStillContract,
  startExportContract,
  listExportsContract,
] as const;
