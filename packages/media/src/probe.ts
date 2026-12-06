import { Camera } from "@tape-deck/domain";
import { DateTime, Effect, Option, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { cameraOf } from "./camera.js";
import { MediaFailed } from "./media-failed.js";

const Tags = Schema.Record(Schema.String, Schema.String);

const ProbeStream = Schema.Struct({
  avg_frame_rate: Schema.optionalKey(Schema.String),
  codec_name: Schema.optionalKey(Schema.String),
  codec_type: Schema.optionalKey(Schema.String),
  color_transfer: Schema.optionalKey(Schema.String),
  disposition: Schema.optionalKey(
    Schema.Struct({ attached_pic: Schema.optionalKey(Schema.Finite) })
  ),
  duration: Schema.optionalKey(Schema.String),
  height: Schema.optionalKey(Schema.Int),
  r_frame_rate: Schema.optionalKey(Schema.String),
  side_data_list: Schema.optionalKey(
    Schema.Array(Schema.Struct({ rotation: Schema.optionalKey(Schema.Finite) }))
  ),
  tags: Schema.optionalKey(Tags),
  width: Schema.optionalKey(Schema.Int),
});

export const ProbeOutput = Schema.Struct({
  format: Schema.optionalKey(
    Schema.Struct({
      duration: Schema.optionalKey(Schema.String),
      tags: Schema.optionalKey(Tags),
    })
  ),
  streams: Schema.optionalKey(Schema.Array(ProbeStream)),
});

export type ProbeOutputValue = typeof ProbeOutput.Type;

type ProbeStreamValue = typeof ProbeStream.Type;

export const Rotation = Schema.Literals([0, 90, 180, -90]);

export type RotationValue = typeof Rotation.Type;

export const DateSource = Schema.Literals([
  "file-name",
  "quicktime",
  "creation-time",
  "file-modified",
]);

export const ClipInfo = Schema.Struct({
  camera: Camera,
  dateSource: DateSource,
  durationUs: Schema.Int,
  file: Schema.String,
  fps: Schema.Finite,
  hasAudio: Schema.Boolean,
  hdr: Schema.Boolean,
  height: Schema.Int,
  lrf: Schema.NullOr(Schema.String),
  rotation: Rotation,
  shotAtUs: Schema.Int,
  width: Schema.Int,
});

export type ClipInfoValue = typeof ClipInfo.Type;

export interface FileFacts {
  readonly lrf: string | null;
  readonly modifiedUs: number;
}

const VIDEO_EXTENSIONS = new Set(["mp4", "mov", "m4v"]);

const HDR_TRANSFERS = new Set(["arib-std-b67", "smpte2084"]);

const extensionOf = (name: string) => {
  const dot = name.lastIndexOf(".");

  return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
};

const baseOf = (name: string) => {
  const dot = name.lastIndexOf(".");

  return dot <= 0 ? name : name.slice(0, dot);
};

export interface TripFile {
  readonly file: string;
  readonly lrf: string | null;
}

export const tripFiles = (names: readonly string[]): readonly TripFile[] => {
  const visible = names.filter((name) => !name.startsWith("."));

  const lrfs = new Map(
    visible.flatMap((name) =>
      extensionOf(name) === "lrf"
        ? [[baseOf(name).toLowerCase(), name] as const]
        : []
    )
  );

  return visible
    .filter((name) => VIDEO_EXTENSIONS.has(extensionOf(name)))
    .toSorted()
    .map((file) => ({
      file,
      lrf: lrfs.get(baseOf(file).toLowerCase()) ?? null,
    }));
};

export const normalizeRotation = (degrees: number): RotationValue => {
  const quarter = (((Math.round(degrees / 90) % 4) + 4) % 4) * 90;

  if (quarter === 90) {
    return 90;
  }

  if (quarter === 180) {
    return 180;
  }

  return quarter === 270 ? -90 : 0;
};

const wallUs = (iso: string) =>
  DateTime.make(iso).pipe(
    Option.filter(
      (date) => DateTime.formatIso(date).slice(0, 19) === iso.slice(0, 19)
    ),
    Option.map((date) => DateTime.toEpochMillis(date) * 1000)
  );

const DJI_NAME =
  /DJI_(?<year>\d{4})(?<month>\d{2})(?<day>\d{2})(?<hour>\d{2})(?<minute>\d{2})(?<second>\d{2})/u;

export const wallTimeFromName = (file: string): Option.Option<number> => {
  const parts = DJI_NAME.exec(file)?.groups;

  if (parts === undefined) {
    return Option.none();
  }

  return wallUs(
    `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`
  );
};

const LOCAL_ISO = /^(?<local>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})/u;

export const wallTimeFromLocalIso = (value: string): Option.Option<number> => {
  const local = LOCAL_ISO.exec(value)?.groups?.local;

  return local === undefined ? Option.none() : wallUs(`${local}Z`);
};

const tagOf = (tags: Readonly<Record<string, string>>, name: string) =>
  Option.fromNullishOr(
    Object.entries(tags).find(([key]) => key.toLowerCase() === name)?.[1]
  );

const shotAt = (
  file: string,
  tags: Readonly<Record<string, string>>,
  modifiedUs: number
) =>
  Option.match(wallTimeFromName(file), {
    onNone: () =>
      Option.match(
        Option.flatMap(
          tagOf(tags, "com.apple.quicktime.creationdate"),
          wallTimeFromLocalIso
        ),
        {
          onNone: () =>
            Option.match(
              Option.flatMap(
                tagOf(tags, "creation_time"),
                wallTimeFromLocalIso
              ),
              {
                onNone: () => ({
                  dateSource: "file-modified" as const,
                  shotAtUs: modifiedUs,
                }),
                onSome: (shotAtUs) => ({
                  dateSource: "creation-time" as const,
                  shotAtUs,
                }),
              }
            ),
          onSome: (shotAtUs) => ({
            dateSource: "quicktime" as const,
            shotAtUs,
          }),
        }
      ),
    onSome: (shotAtUs) => ({ dateSource: "file-name" as const, shotAtUs }),
  });

const rate = (value: string | undefined) => {
  const [numerator, denominator] = (value ?? "").split("/").map(Number);

  if (
    numerator === undefined ||
    denominator === undefined ||
    !Number.isFinite(numerator) ||
    !Number.isFinite(denominator) ||
    denominator === 0
  ) {
    return 0;
  }

  return numerator / denominator;
};

const seconds = (value: string | undefined) => {
  const parsed = Number(value);

  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

const isPicture = (stream: ProbeStreamValue) =>
  stream.disposition?.attached_pic === 1 ||
  stream.codec_name === "mjpeg" ||
  stream.codec_name === "png";

export const clipInfoFrom = (
  file: string,
  output: ProbeOutputValue,
  facts: FileFacts
): Option.Option<ClipInfoValue> => {
  const streams = output.streams ?? [];

  const video = streams.find(
    (stream) => stream.codec_type === "video" && !isPicture(stream)
  );

  if (
    video === undefined ||
    video.width === undefined ||
    video.height === undefined
  ) {
    return Option.none();
  }

  const rotation = normalizeRotation(
    video.side_data_list?.find((entry) => entry.rotation !== undefined)
      ?.rotation ?? 0
  );

  const turned = rotation === 90 || rotation === -90;
  const formatTags = output.format?.tags ?? {};

  const durationSeconds =
    seconds(output.format?.duration) || seconds(video.duration);

  const fps = rate(video.avg_frame_rate) || rate(video.r_frame_rate);

  return Option.some({
    camera: cameraOf({ formatTags, videoHandler: video.tags?.handler_name }),
    ...shotAt(file, formatTags, facts.modifiedUs),
    durationUs: Math.round(durationSeconds * 1_000_000),
    file,
    fps,
    hasAudio: streams.some((stream) => stream.codec_type === "audio"),
    hdr: HDR_TRANSFERS.has(video.color_transfer ?? ""),
    height: turned ? video.width : video.height,
    lrf: facts.lrf,
    rotation,
    width: turned ? video.height : video.width,
  });
};

export const probeCommand = (path: string) =>
  ChildProcess.make("ffprobe", [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_entries",
    "stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,color_transfer,duration:stream_tags=handler_name:stream_disposition=attached_pic:stream_side_data=rotation:format=duration:format_tags",
    path,
  ]);

const decodeOutput = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ProbeOutput)
);

export const probe = Effect.fn("Media.probe")(function* probe(
  path: string,
  file: string,
  facts: FileFacts
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const failed = (message: string) =>
    new MediaFailed({
      file: path,
      message: `ffprobe could not read ${path}: ${message}. Fix: check that the file is a complete video and that ffprobe is on PATH.`,
      tool: "ffprobe",
    });

  const text = yield* spawner
    .string(probeCommand(path), { includeStderr: false })
    .pipe(Effect.mapError((cause) => failed(cause.message)));

  const output = yield* decodeOutput(text).pipe(
    Effect.mapError((cause) => failed(cause.message))
  );

  return yield* Effect.fromOption(clipInfoFrom(file, output, facts)).pipe(
    Effect.mapError(() => failed("it has no video stream"))
  );
});
