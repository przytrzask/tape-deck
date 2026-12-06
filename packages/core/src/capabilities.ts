import { listOverlays } from "./handlers/assets.js";
import {
  addClip,
  applyPreset,
  createProject,
  getProject,
  removeClip,
  setEffectParam,
  setLook,
  toggleEffect,
} from "./handlers/edits.js";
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
  createProject,
  getProject,
  addClip,
  removeClip,
  setLook,
  toggleEffect,
  setEffectParam,
  applyPreset,
  listOverlays,
] as const;
