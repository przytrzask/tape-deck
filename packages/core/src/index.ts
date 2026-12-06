export { capabilities } from "./capabilities.js";

export { TapeDeckConfig } from "./config.js";

export { ConfigService } from "./config-service.js";

export { Events } from "./events/events.js";

export { MEDIA_PREFIX, cachePaths } from "./footage/cache-paths.js";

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
  applyPreset,
  createProject,
  getProject,
  overlaysOf,
  removeClip,
  setEffectParam,
  setLook,
  snapshotOf,
  toggleEffect,
} from "./handlers/edits.js";

export { listOverlays } from "./handlers/assets.js";

export { Assets, isOverlayVideo } from "./assets/assets.js";

export { PROJECT_FILE, ProjectStore } from "./projects/project-store.js";

export type {
  ProjectEdit,
  ProjectStoreError,
} from "./projects/project-store.js";

export { JobQueue } from "./jobs/job-queue.js";

export type { JobError, JobWork } from "./jobs/job-queue.js";

export { CoreServices } from "./services.js";
