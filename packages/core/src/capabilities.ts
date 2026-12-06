import {
  cancelJob,
  getClipThumbnails,
  getJob,
  listClips,
  listTrips,
  prepareClip,
  setClockFix,
} from "./handlers/footage.js";
import { listProjects } from "./handlers/projects.js";

export const capabilities = [
  listProjects,
  listTrips,
  listClips,
  setClockFix,
  getClipThumbnails,
  prepareClip,
  getJob,
  cancelJob,
] as const;
