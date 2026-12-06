import { Effect, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { MediaFailed } from "./media-failed.js";
import { lastLines, runFfmpeg, scaleFilter } from "./prepare.js";
import type { VideoEncoder } from "./prepare.js";
import { PROGRESS_ARGS } from "./progress.js";
import { THUMBNAIL_EDGE } from "./thumbnails.js";

export const OVERLAY_EDGE = 1920;

export const OVERLAY_FPS = 30;

export const OVERLAY_INFO_FILE = "info.json";

export const OVERLAY_THUMBNAIL_FILE = "thumb.jpg";

export const overlayCopyFile = (alpha: boolean) =>
  alpha ? "overlay.webm" : "overlay.mp4";

export const overlayCopyPart = (alpha: boolean) =>
  alpha ? "overlay.part.webm" : "overlay.part.mp4";

export const OverlayInfo = Schema.Struct({
  alpha: Schema.Boolean,
  brightness: Schema.optionalKey(
    Schema.Finite.check(Schema.isBetween({ maximum: 1, minimum: 0 }))
  ),
  codec: Schema.String,
  durationUs: Schema.Int,
  greenShare: Schema.optionalKey(
    Schema.Finite.check(Schema.isBetween({ maximum: 1, minimum: 0 }))
  ),
  height: Schema.Int,
  width: Schema.Int,
});

export type OverlayInfoValue = typeof OverlayInfo.Type;

const OverlayProbe = Schema.Struct({
  format: Schema.optionalKey(
    Schema.Struct({ duration: Schema.optionalKey(Schema.String) })
  ),
  streams: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        codec_name: Schema.optionalKey(Schema.String),
        codec_type: Schema.optionalKey(Schema.String),
        duration: Schema.optionalKey(Schema.String),
        height: Schema.optionalKey(Schema.Int),
        pix_fmt: Schema.optionalKey(Schema.String),
        tags: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
        width: Schema.optionalKey(Schema.Int),
      })
    )
  ),
});

const decodeOverlayProbe = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OverlayProbe)
);

const ALPHA_FORMATS = /^(?:yuva|rgba|bgra|argb|abgr|gbrap|ya\d)/u;

export const hasAlpha = (pixelFormat: string, alphaMode?: string) =>
  ALPHA_FORMATS.test(pixelFormat) || alphaMode === "1";

export const overlayProbeCommand = (path: string) =>
  ChildProcess.make("ffprobe", [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_entries",
    "stream=codec_type,codec_name,width,height,pix_fmt,duration:stream_tags=alpha_mode:format=duration",
    path,
  ]);

export const overlayInfoFrom = (
  output: typeof OverlayProbe.Type
): OverlayInfoValue | undefined => {
  const video = output.streams?.find((stream) => stream.codec_type === "video");

  if (
    video === undefined ||
    video.width === undefined ||
    video.height === undefined
  ) {
    return undefined;
  }

  const seconds = Number(output.format?.duration ?? video.duration ?? "");
  const tags = video.tags ?? {};

  return {
    alpha: hasAlpha(video.pix_fmt ?? "", tags.alpha_mode ?? tags.ALPHA_MODE),
    codec: video.codec_name ?? "",
    durationUs: Number.isFinite(seconds) ? Math.round(seconds * 1_000_000) : 0,
    height: video.height,
    width: video.width,
  };
};

export const probeOverlay = Effect.fn("Media.probeOverlay")(
  function* probeOverlay(path: string) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const failed = (message: string) =>
      new MediaFailed({
        file: path,
        message: `ffprobe could not read the overlay video ${path}: ${message}. Fix: check that the file is a complete video and that ffprobe is on PATH.`,
        tool: "ffprobe",
      });

    const text = yield* spawner
      .string(overlayProbeCommand(path), { includeStderr: false })
      .pipe(Effect.mapError((cause) => failed(cause.message)));

    const output = yield* decodeOverlayProbe(text).pipe(
      Effect.mapError((cause) => failed(cause.message))
    );

    return yield* Effect.fromNullishOr(overlayInfoFrom(output)).pipe(
      Effect.mapError(() => failed("it has no video stream"))
    );
  }
);

export interface OverlayCopyRequest {
  readonly info: OverlayInfoValue;
  readonly input: string;
  readonly output: string;
}

export type OverlayEncoder = VideoEncoder | "libvpx-vp9";

const decodeAlpha = (info: OverlayInfoValue) =>
  info.alpha && info.codec === "vp9" ? ["-c:v", "libvpx-vp9"] : [];

const OVERLAY_ENCODER_ARGS: Readonly<
  Record<OverlayEncoder, readonly string[]>
> = {
  h264_videotoolbox: [
    "-c:v",
    "h264_videotoolbox",
    "-b:v",
    "16M",
    "-profile:v",
    "high",
  ],
  "libvpx-vp9": [
    "-c:v",
    "libvpx-vp9",
    "-pix_fmt",
    "yuva420p",
    "-crf",
    "28",
    "-b:v",
    "0",
    "-row-mt",
    "1",
    "-deadline",
    "good",
    "-cpu-used",
    "4",
  ],
  libx264: [
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "16",
    "-profile:v",
    "high",
  ],
};

export const overlayEncoders = (
  info: OverlayInfoValue,
  encoders: readonly VideoEncoder[]
): readonly OverlayEncoder[] => (info.alpha ? ["libvpx-vp9"] : encoders);

export const overlayCopyArgs = (
  request: OverlayCopyRequest,
  encoder: OverlayEncoder
): readonly string[] => [
  "-hide_banner",
  "-v",
  "error",
  "-y",
  ...decodeAlpha(request.info),
  "-i",
  request.input,
  "-map",
  "0:v:0",
  "-an",
  "-vf",
  [
    scaleFilter(OVERLAY_EDGE),
    `fps=${OVERLAY_FPS}`,
    `format=${request.info.alpha ? "yuva420p" : "yuv420p"}`,
  ].join(","),
  ...OVERLAY_ENCODER_ARGS[encoder],
  "-g",
  String(OVERLAY_FPS * 2),
  ...(request.info.alpha
    ? ["-f", "webm"]
    : ["-movflags", "+faststart", "-f", "mp4"]),
  ...PROGRESS_ARGS,
  request.output,
];

export const makeOverlayCopy = Effect.fn("Media.makeOverlayCopy")(
  function* makeOverlayCopy(
    request: OverlayCopyRequest,
    encoders: readonly VideoEncoder[],
    onProgress: (fraction: number) => Effect.Effect<void>
  ) {
    const failed = (message: string) =>
      new MediaFailed({
        file: request.input,
        message: `ffmpeg could not make the overlay copy of ${request.input}: ${message}. Fix: check that the file plays and that ffmpeg (with libvpx-vp9 for transparent videos) is on PATH, then pick the overlay again.`,
        tool: "ffmpeg",
      });

    let reason = "no encoder is available";

    for (const encoder of overlayEncoders(request.info, encoders)) {
      const { code, stderr } = yield* runFfmpeg(
        overlayCopyArgs(request, encoder),
        request.info.durationUs,
        onProgress
      ).pipe(Effect.mapError((cause) => failed(cause.message)));

      if (code === ChildProcessSpawner.ExitCode(0)) {
        return encoder;
      }

      reason = `${encoder} exited with code ${code}${stderr.trim() === "" ? "" : `: ${lastLines(stderr)}`}`;
    }

    return yield* failed(reason);
  }
);

export interface OverlayThumbnailRequest {
  readonly info: OverlayInfoValue;
  readonly input: string;
  readonly output: string;
}

export const overlayThumbnailArgs = ({
  info,
  input,
  output,
}: OverlayThumbnailRequest): readonly string[] => {
  const scale = `scale=${THUMBNAIL_EDGE}:-2`;

  const picture = info.alpha
    ? [
        "-filter_complex",
        `[0:v]${scale},format=yuva420p,split[top][under];[under]format=yuv420p,drawbox=c=0x707070:t=fill[grey];[grey][top]overlay=format=auto,format=yuvj420p`,
      ]
    : ["-vf", `${scale},format=yuvj420p`];

  return [
    "-v",
    "error",
    "-y",
    "-ss",
    (Math.floor(info.durationUs / 2) / 1_000_000).toFixed(3),
    ...decodeAlpha(info),
    "-i",
    input,
    "-frames:v",
    "1",
    ...picture,
    "-q:v",
    "4",
    "-update",
    "1",
    output,
  ];
};

export const makeOverlayThumbnail = Effect.fn("Media.makeOverlayThumbnail")(
  function* makeOverlayThumbnail(request: OverlayThumbnailRequest) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const failed = (message: string) =>
      new MediaFailed({
        file: request.input,
        message: `ffmpeg could not make the thumbnail of ${request.input}: ${message}. Fix: check that the file plays and that ffmpeg is on PATH.`,
        tool: "ffmpeg",
      });

    const code = yield* spawner
      .exitCode(ChildProcess.make("ffmpeg", overlayThumbnailArgs(request)))
      .pipe(Effect.mapError((cause) => failed(cause.message)));

    if (code !== ChildProcessSpawner.ExitCode(0)) {
      return yield* failed(`exit code ${code}`);
    }

    return request.output;
  }
);

const MEAN_LUMA = /lavfi\.signalstats\.YAVG=(?<value>[\d.]+)/u;

export const brightnessFrom = (text: string) => {
  const value = Number(MEAN_LUMA.exec(text)?.groups?.value ?? Number.NaN);

  return Number.isFinite(value)
    ? Math.min(1, Math.max(0, value / 255))
    : undefined;
};

const meanLumaCommand = (image: string, filter: string) =>
  ChildProcess.make("ffmpeg", [
    "-v",
    "error",
    "-i",
    image,
    "-vf",
    `${filter}format=yuvj420p,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-`,
    "-f",
    "null",
    "-",
  ]);

export const brightnessCommand = (image: string) => meanLumaCommand(image, "");

export const SCREEN_GREEN_LEVEL = 160;

export const SCREEN_GREEN_MARGIN = 110;

const screenGreenMask = `255*gte(g(X\\,Y)\\,${SCREEN_GREEN_LEVEL})*gte(g(X\\,Y)-max(r(X\\,Y)\\,b(X\\,Y))\\,${SCREEN_GREEN_MARGIN})`;

export const greenShareCommand = (image: string) =>
  meanLumaCommand(
    image,
    `format=rgb24,geq=r='${screenGreenMask}':g='${screenGreenMask}':b='${screenGreenMask}',`
  );

const measureMean = (
  image: string,
  command: ChildProcess.Command,
  what: string
) => {
  const failed = (message: string) =>
    new MediaFailed({
      file: image,
      message: `ffmpeg could not measure the ${what} of ${image}: ${message}. Fix: check that the thumbnail is a complete JPEG and that ffmpeg is on PATH.`,
      tool: "ffmpeg",
    });

  return Effect.gen(function* measureMeanEffect() {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const text = yield* spawner
      .string(command, { includeStderr: false })
      .pipe(Effect.mapError((cause) => failed(cause.message)));

    return yield* Effect.fromNullishOr(brightnessFrom(text)).pipe(
      Effect.mapError(() => failed("signalstats printed no mean luma"))
    );
  });
};

export const measureBrightness = Effect.fn("Media.measureBrightness")(
  function* measureBrightness(image: string) {
    return yield* measureMean(image, brightnessCommand(image), "brightness");
  }
);

export const measureGreenShare = Effect.fn("Media.measureGreenShare")(
  function* measureGreenShare(image: string) {
    return yield* measureMean(
      image,
      greenShareCommand(image),
      "screen-green share"
    );
  }
);
