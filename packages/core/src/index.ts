export { capabilities } from "./capabilities.js";

export { TapeDeckConfig } from "./config.js";

export { ConfigService } from "./config-service.js";

export { Events } from "./events/events.js";

export {
  EXPORTS_SEGMENT,
  EXPORT_WORK_SEGMENT,
  MEDIA_PREFIX,
  cachePaths,
} from "./footage/cache-paths.js";

export type { CachePaths } from "./footage/cache-paths.js";

export { Footage } from "./footage/footage.js";

export {
  cancelJob,
  getClipThumbnails,
  getJob,
  listClips,
  listTrips,
  prepareClip,
  setClockFix,
} from "./handlers/footage.js";

export { listProjects } from "./handlers/projects.js";

export {
  addClip,
  addTitle,
  applyPreset,
  createProject,
  getProject,
  moveClip,
  moveTitle,
  overlaysOf,
  redo,
  removeClip,
  removeTitle,
  setClipLook,
  setEffectParam,
  setLook,
  setMusic,
  setSettings,
  setSound,
  setTransition,
  snapshotOf,
  splitClip,
  toggleEffect,
  trimClip,
  undo,
  updateTitle,
} from "./handlers/edits.js";

export { listMusic, listOverlays } from "./handlers/assets.js";

export { Assets, isMusicFile, isOverlayVideo } from "./assets/assets.js";

export type { MusicFile } from "./assets/assets.js";

export { PROJECT_FILE, ProjectStore } from "./projects/project-store.js";

export type {
  ProjectEdit,
  ProjectStoreError,
} from "./projects/project-store.js";

export { JobQueue } from "./jobs/job-queue.js";

export type { JobError, JobReport, JobWork } from "./jobs/job-queue.js";

export { CoreServices } from "./services.js";

export { AgentEdits } from "./agents/agent-edits.js";

export type { AgentSession } from "./agents/agent-edits.js";

export { Caller, USER, agentCaller, sessionLabel } from "./agents/caller.js";

export type { AgentCaller, CallerValue } from "./agents/caller.js";

export {
  AGENT_IDLE,
  VERSIONS_DIR,
  Versions,
  restoredLabel,
} from "./projects/versions.js";

export type { VersionsOptions } from "./projects/versions.js";

export { Renderer } from "./render/renderer.js";

export type {
  FilmRequest,
  FilmSource,
  StillRequest,
} from "./render/renderer.js";

export {
  listVersions,
  restoreVersion,
  saveVersion,
} from "./handlers/versions.js";

export {
  STILL_EDGE,
  getStill,
  listExports,
  startExport,
  stillSize,
} from "./handlers/render.js";

export {
  COPY_SHARE,
  RENDER_SHARE,
  RETRY_EVERY,
  copyRanges,
  exportWork,
  gainOf,
  listExportFiles,
  mixSegments,
} from "./jobs/export.js";

export type { CopyRange } from "./jobs/export.js";
