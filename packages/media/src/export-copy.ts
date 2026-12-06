import { AUDIO_RATE } from "@tape-deck/domain";
import { Effect } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { MediaFailed } from "./media-failed.js";
import { lastLines, runFfmpeg, videoFilter } from "./prepare.js";
import type { VideoEncoder } from "./prepare.js";
import type { RotationValue } from "./probe.js";
import { PROGRESS_ARGS } from "./progress.js";

export interface ExportCopyRequest {
  readonly audio: string | null;
  readonly durationUs: number;
  readonly edge: number;
  readonly fps: number;
  readonly input: string;
  readonly rotation: RotationValue;
  readonly startUs: number;
  readonly video: string;
}

const FULL_HD_EDGE = 1920;

export const exportBitrate = (edge: number) =>
  edge > FULL_HD_EDGE ? "120M" : "40M";

export const seconds = (us: number) => (us / 1_000_000).toFixed(6);

const encoderArgs = (encoder: VideoEncoder, edge: number): readonly string[] =>
  encoder === "h264_videotoolbox"
    ? [
        "-c:v",
        "h264_videotoolbox",
        "-b:v",
        exportBitrate(edge),
        "-profile:v",
        "high",
      ]
    : [
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "12",
        "-profile:v",
        "high",
      ];

export const exportCopyArgs = (
  request: ExportCopyRequest,
  encoder: VideoEncoder
): readonly string[] => [
  "-hide_banner",
  "-v",
  "error",
  "-y",
  ...PROGRESS_ARGS,
  ...(request.rotation === 0 ? [] : ["-display_rotation:v:0", "0"]),
  ...(request.startUs > 0 ? ["-ss", seconds(request.startUs)] : []),
  "-t",
  seconds(request.durationUs),
  "-i",
  request.input,
  "-map",
  "0:v:0",
  "-vf",
  videoFilter(request.rotation, request.edge, request.fps),
  ...encoderArgs(encoder, request.edge),
  "-an",
  "-write_tmcd",
  "0",
  "-f",
  "mp4",
  request.video,
  ...(request.audio === null
    ? []
    : [
        "-map",
        "0:a:0",
        "-vn",
        "-c:a",
        "pcm_s16le",
        "-ar",
        String(AUDIO_RATE),
        "-ac",
        "2",
        "-f",
        "wav",
        request.audio,
      ]),
];

export const makeExportCopy = Effect.fn("Media.makeExportCopy")(
  function* makeExportCopy(
    request: ExportCopyRequest,
    encoders: readonly VideoEncoder[],
    onProgress: (fraction: number) => Effect.Effect<void>
  ) {
    const failed = (message: string) =>
      new MediaFailed({
        file: request.input,
        message: `ffmpeg could not make the export copy of ${request.input}: ${message}. Fix: check that the file plays and that ffmpeg is on PATH, then export again.`,
        tool: "ffmpeg",
      });

    let reason = "no encoder is available";

    for (const encoder of encoders) {
      const { code, stderr } = yield* runFfmpeg(
        exportCopyArgs(request, encoder),
        request.durationUs,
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
