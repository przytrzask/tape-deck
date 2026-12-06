export { cameraOf } from "./camera.js";

export type { CameraHints } from "./camera.js";

export { MediaFailed } from "./media-failed.js";

export {
  exportBitrate,
  exportCopyArgs,
  makeExportCopy,
  seconds,
} from "./export-copy.js";

export type { ExportCopyRequest } from "./export-copy.js";

export {
  AUDIO_BITRATE,
  mixAudio,
  mixAudioArgs,
  mixFilter,
  mixInputs,
} from "./mix-audio.js";

export type { MixRequest, MixSegment, MixSound } from "./mix-audio.js";

export {
  PREVIEW_EDGE,
  PREVIEW_FPS,
  encodersCommand,
  listEncoders,
  pickEncoders,
  prepareArgs,
  preparePreview,
  previewFilter,
  rotationFilters,
  runFfmpeg,
  scaleFilter,
  videoFilter,
} from "./prepare.js";

export type { PrepareRequest, VideoEncoder } from "./prepare.js";

export {
  ClipInfo,
  DateSource,
  ProbeOutput,
  Rotation,
  clipInfoFrom,
  normalizeRotation,
  probe,
  probeCommand,
  tripFiles,
  wallTimeFromLocalIso,
  wallTimeFromName,
} from "./probe.js";

export type {
  ClipInfoValue,
  FileFacts,
  ProbeOutputValue,
  RotationValue,
  TripFile,
} from "./probe.js";

export { PROGRESS_ARGS, parseProgress, progressFraction } from "./progress.js";

export type { FfmpegProgress } from "./progress.js";

export {
  THUMBNAIL_EDGE,
  THUMBNAIL_POINTS,
  makeThumbnail,
  thumbnailCommand,
  thumbnailName,
} from "./thumbnails.js";

export type { ThumbnailPoint, ThumbnailRequest } from "./thumbnails.js";
