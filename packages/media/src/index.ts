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
  MUSIC_FADE_US,
  mixAudio,
  mixAudioArgs,
  mixFilter,
  mixInputs,
  musicSpan,
} from "./mix-audio.js";

export type {
  MixMusic,
  MixRequest,
  MixSegment,
  MixSound,
  MusicSpan,
} from "./mix-audio.js";

export {
  MUSIC_BITRATE,
  MUSIC_PREVIEW_FILE,
  MUSIC_PREVIEW_PART,
  audioInfoFrom,
  audioProbeCommand,
  musicPreviewArgs,
  prepareMusicPreview,
  probeAudio,
} from "./music.js";

export type { AudioInfo, MusicPreviewRequest } from "./music.js";

export {
  OVERLAY_EDGE,
  OVERLAY_FPS,
  OVERLAY_INFO_FILE,
  OVERLAY_THUMBNAIL_FILE,
  OverlayInfo,
  SCREEN_GREEN_LEVEL,
  SCREEN_GREEN_MARGIN,
  brightnessCommand,
  brightnessFrom,
  greenShareCommand,
  hasAlpha,
  makeOverlayCopy,
  makeOverlayThumbnail,
  measureBrightness,
  measureGreenShare,
  overlayCopyArgs,
  overlayCopyFile,
  overlayCopyPart,
  overlayEncoders,
  overlayInfoFrom,
  overlayProbeCommand,
  overlayThumbnailArgs,
  probeOverlay,
} from "./overlay-copy.js";

export type {
  OverlayCopyRequest,
  OverlayEncoder,
  OverlayInfoValue,
  OverlayThumbnailRequest,
} from "./overlay-copy.js";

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
