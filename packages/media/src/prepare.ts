import { Effect, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { MediaFailed } from "./media-failed.js";
import type { RotationValue } from "./probe.js";
import { PROGRESS_ARGS, parseProgress, progressFraction } from "./progress.js";

export const PREVIEW_EDGE = 1280;

export const PREVIEW_FPS = 30;

export type VideoEncoder = "h264_videotoolbox" | "libx264";

export const pickEncoders = (encoderList: string): readonly VideoEncoder[] =>
  /\bh264_videotoolbox\b/u.test(encoderList)
    ? ["h264_videotoolbox", "libx264"]
    : ["libx264"];

export const encodersCommand = ChildProcess.make("ffmpeg", [
  "-hide_banner",
  "-encoders",
]);

export const listEncoders = Effect.gen(function* listEncoders() {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  return pickEncoders(
    yield* spawner.string(encodersCommand).pipe(
      Effect.mapError(
        (cause) =>
          new MediaFailed({
            file: "ffmpeg",
            message: `Could not list the ffmpeg encoders: ${cause.message}. Fix: install ffmpeg and put it on PATH.`,
            tool: "ffmpeg",
          })
      )
    )
  );
});

export interface PrepareRequest {
  readonly durationUs: number;
  readonly input: string;
  readonly mode: "copy" | "encode";
  readonly output: string;
  readonly rotation: RotationValue;
}

export const rotationFilters = (rotation: RotationValue): readonly string[] => {
  if (rotation === -90) {
    return ["transpose=clock"];
  }

  if (rotation === 90) {
    return ["transpose=cclock"];
  }

  return rotation === 180 ? ["hflip", "vflip"] : [];
};

export const ENCODER_ARGS: Readonly<Record<VideoEncoder, readonly string[]>> = {
  h264_videotoolbox: [
    "-c:v",
    "h264_videotoolbox",
    "-b:v",
    "6M",
    "-profile:v",
    "high",
  ],
  libx264: [
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-profile:v",
    "high",
  ],
};

export const scaleFilter = (edge: number) =>
  `scale='if(gt(iw,ih),min(${edge},iw),-2)':'if(gt(iw,ih),-2,min(${edge},ih))'`;

export const videoFilter = (
  rotation: RotationValue,
  edge: number,
  fps: number
) =>
  [
    ...rotationFilters(rotation),
    scaleFilter(edge),
    `fps=${fps}`,
    "format=yuv420p",
  ].join(",");

export const previewFilter = (rotation: RotationValue) =>
  videoFilter(rotation, PREVIEW_EDGE, PREVIEW_FPS);

export const prepareArgs = (
  request: PrepareRequest,
  encoder: VideoEncoder
): readonly string[] => {
  const unrotate =
    request.mode === "encode" && request.rotation !== 0
      ? ["-display_rotation:v:0", "0"]
      : [];

  const codec =
    request.mode === "copy"
      ? ["-c", "copy"]
      : [
          "-vf",
          previewFilter(request.rotation),
          ...ENCODER_ARGS[encoder],
          "-c:a",
          "aac",
          "-b:a",
          "128k",
          "-ac",
          "2",
        ];

  return [
    "-hide_banner",
    "-v",
    "error",
    "-y",
    ...unrotate,
    "-i",
    request.input,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    ...codec,
    "-write_tmcd",
    "0",
    "-movflags",
    "+faststart",
    ...PROGRESS_ARGS,
    "-f",
    "mp4",
    request.output,
  ];
};

export const lastLines = (text: string) =>
  text.trim().split("\n").slice(-3).join(" | ");

export const runFfmpeg = (
  args: readonly string[],
  durationUs: number,
  onProgress: (fraction: number) => Effect.Effect<void>
) =>
  Effect.gen(function* runFfmpegEffect() {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const handle = yield* spawner.spawn(ChildProcess.make("ffmpeg", args));

    const [, stderr] = yield* Effect.all(
      [
        handle.stdout.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          parseProgress,
          Stream.runForEach((progress) =>
            onProgress(progressFraction(progress, durationUs))
          )
        ),
        Stream.mkString(Stream.decodeText(handle.stderr)),
      ],
      { concurrency: 2 }
    );

    return { code: yield* handle.exitCode, stderr };
  }).pipe(Effect.scoped);

export const preparePreview = Effect.fn("Media.preparePreview")(
  function* preparePreview(
    request: PrepareRequest,
    encoders: readonly VideoEncoder[],
    onProgress: (fraction: number) => Effect.Effect<void>
  ) {
    const failed = (message: string) =>
      new MediaFailed({
        file: request.input,
        message: `ffmpeg could not prepare ${request.input}: ${message}. Fix: check that the file plays and that ffmpeg is on PATH, then prepare the clip again.`,
        tool: "ffmpeg",
      });

    const attempts: readonly VideoEncoder[] =
      request.mode === "copy" ? ["libx264"] : encoders;

    let reason = "no encoder is available";

    for (const encoder of attempts) {
      const { code, stderr } = yield* runFfmpeg(
        prepareArgs(request, encoder),
        request.durationUs,
        onProgress
      ).pipe(Effect.mapError((cause) => failed(cause.message)));

      if (code === ChildProcessSpawner.ExitCode(0)) {
        return request.mode === "copy" ? "copy" : encoder;
      }

      reason = `${request.mode === "copy" ? "stream copy" : encoder} exited with code ${code}${stderr.trim() === "" ? "" : `: ${lastLines(stderr)}`}`;
    }

    return yield* failed(reason);
  }
);
