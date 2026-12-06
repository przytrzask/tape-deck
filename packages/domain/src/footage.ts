import { Schema } from "effect";

import { Micros } from "./ids.js";

const NAME_PATTERN = /^[^./\\][^/\\]*$/u;

const CLIP_PATTERN = /^[^./\\][^/\\]*\/[^./\\][^/\\]*$/u;

export const TripId = Schema.String.check(Schema.isPattern(NAME_PATTERN))
  .pipe(Schema.brand("TripId"))
  .annotate({
    description:
      "A trip: the name of one folder directly inside the footage folder, for example `LAAX`",
  });

export type TripIdValue = typeof TripId.Type;

export const ClipId = Schema.String.check(Schema.isPattern(CLIP_PATTERN))
  .pipe(Schema.brand("ClipId"))
  .annotate({
    description:
      "A clip: `<trip>/<file>`, for example `LAAX/DJI_20260114203205_0002_D.MP4`. It stays the same across restarts",
  });

export type ClipIdValue = typeof ClipId.Type;

export const clipIdOf = (trip: string, file: string): ClipIdValue =>
  ClipId.make(`${trip}/${file}`);

export const clipParts = (clipId: ClipIdValue) => {
  const slash = clipId.indexOf("/");

  return {
    file: clipId.slice(slash + 1),
    trip: TripId.make(clipId.slice(0, slash)),
  };
};

export const CAMERAS = [
  "pocket-3",
  "dji",
  "action-2",
  "neo",
  "iphone",
  "other",
] as const;

export const Camera = Schema.Literals(CAMERAS).annotate({
  description:
    "The camera that shot a clip: `pocket-3` (DJI Osmo Pocket 3), `dji` (older DJI camera with no model tag), `action-2` (DJI Action 2), `neo` (DJI Neo drone), `iphone`, or `other`",
});

export type CameraValue = typeof Camera.Type;

export const Orientation = Schema.Literals(["landscape", "portrait"]);

export const PreviewState = Schema.Literals([
  "none",
  "preparing",
  "ready",
]).annotate({
  description:
    "The clip's preview copy: `none` (not made yet), `preparing` (a prepare job is queued or running) or `ready`",
});

export const ClipSummary = Schema.Struct({
  camera: Camera,
  durationUs: Micros,
  file: Schema.String,
  hdr: Schema.Boolean,
  height: Schema.Int,
  id: ClipId,
  orientation: Orientation,
  preview: PreviewState,
  previewUrl: Schema.optionalKey(Schema.String),
  takenAt: Schema.DateTimeUtc.annotate({
    description:
      "When the clip started, as the camera's wall clock showed it after the trip's clock fix. The UTC fields hold the local time; there is no time zone",
  }),
  thumbnails: Schema.Array(Schema.String).annotate({
    description:
      "URLs of the clip's thumbnails at 15, 50 and 85 % that exist so far; `getClipThumbnails` makes the missing ones",
  }),
  trip: TripId,
  width: Schema.Int,
}).annotate({
  description:
    "One clip in a trip. `width` and `height` are the displayed size, after rotation",
});

export type ClipSummaryValue = typeof ClipSummary.Type;

export const UnreadableClip = Schema.Struct({
  file: Schema.String,
  message: Schema.String,
});

export const TripClips = Schema.Struct({
  clips: Schema.Array(ClipSummary),
  trip: TripId,
  unreadable: Schema.Array(UnreadableClip).annotate({
    description: "Video files in the trip that ffprobe could not read",
  }),
});

export const TripSummary = Schema.Struct({
  id: TripId,
  indexed: Schema.Boolean.annotate({
    description:
      "Whether the trip was indexed before, so `listClips` answers from the cache",
  }),
});

export const ClockShift = Schema.TaggedStruct("Shift", {
  shiftUs: Schema.Int.annotate({
    description:
      "Microseconds added to every clip of the camera, for example -3600000000 for −1 h",
  }),
});

export const ClockRealStart = Schema.TaggedStruct("RealStart", {
  realStart: Schema.DateTimeUtc.annotate({
    description:
      "The real wall-clock time of the camera's first clip in the trip; the others keep their distance from it",
  }),
});

export const ClockClear = Schema.TaggedStruct("Clear", {});

export const ClockFix = Schema.Union([ClockShift, ClockRealStart]);

export type ClockFixValue = typeof ClockFix.Type;

export const ClockFixInput = Schema.Union([
  ClockShift,
  ClockRealStart,
  ClockClear,
]).annotate({
  description:
    "`Shift` moves the camera's clips by `shiftUs`; `RealStart` moves them so the first one starts at `realStart`; `Clear` removes the fix",
});

export const CameraClockFix = Schema.Struct({
  camera: Camera,
  fix: ClockFix,
});

export const TripClock = Schema.Struct({
  fixes: Schema.Array(CameraClockFix),
  trip: TripId,
});

export type TripClockValue = typeof TripClock.Type;

export const ClipThumbnails = Schema.Struct({
  clipId: ClipId,
  thumbnails: Schema.Array(Schema.String),
});
