import { AUDIO_RATE } from "@tape-deck/domain";
import { Effect, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { MediaFailed } from "./media-failed.js";
import { lastLines, runFfmpeg } from "./prepare.js";
import { PROGRESS_ARGS } from "./progress.js";

export const MUSIC_BITRATE = "192k";

export const MUSIC_PREVIEW_FILE = "preview.m4a";

export const MUSIC_PREVIEW_PART = "preview.part.m4a";

const AudioProbe = Schema.Struct({
  format: Schema.optionalKey(
    Schema.Struct({ duration: Schema.optionalKey(Schema.String) })
  ),
  streams: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        codec_type: Schema.optionalKey(Schema.String),
        duration: Schema.optionalKey(Schema.String),
      })
    )
  ),
});

const decodeAudioProbe = Schema.decodeUnknownEffect(
  Schema.fromJsonString(AudioProbe)
);

export interface AudioInfo {
  readonly durationUs: number;
}

export const audioProbeCommand = (path: string) =>
  ChildProcess.make("ffprobe", [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_entries",
    "stream=codec_type,duration:format=duration",
    path,
  ]);

export const audioInfoFrom = (
  output: typeof AudioProbe.Type
): AudioInfo | undefined => {
  const audio = output.streams?.find((stream) => stream.codec_type === "audio");

  if (audio === undefined) {
    return undefined;
  }

  const seconds = Number(audio.duration ?? output.format?.duration ?? "");

  return Number.isFinite(seconds) && seconds > 0
    ? { durationUs: Math.round(seconds * 1_000_000) }
    : undefined;
};

export const probeAudio = Effect.fn("Media.probeAudio")(function* probeAudio(
  path: string
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const failed = (message: string) =>
    new MediaFailed({
      file: path,
      message: `ffprobe could not read the audio file ${path}: ${message}. Fix: check that the file is complete audio (WAV, MP3, M4A, AIFF or FLAC) and that ffprobe is on PATH.`,
      tool: "ffprobe",
    });

  const text = yield* spawner
    .string(audioProbeCommand(path), { includeStderr: false })
    .pipe(Effect.mapError((cause) => failed(cause.message)));

  const output = yield* decodeAudioProbe(text).pipe(
    Effect.mapError((cause) => failed(cause.message))
  );

  const info = audioInfoFrom(output);

  return info ?? (yield* failed("it has no audio stream with a length"));
});

export interface MusicPreviewRequest {
  readonly durationUs: number;
  readonly input: string;
  readonly output: string;
}

export const musicPreviewArgs = (
  request: MusicPreviewRequest
): readonly string[] => [
  "-hide_banner",
  "-v",
  "error",
  "-y",
  ...PROGRESS_ARGS,
  "-i",
  request.input,
  "-map",
  "0:a:0",
  "-vn",
  "-c:a",
  "aac",
  "-b:a",
  MUSIC_BITRATE,
  "-ar",
  String(AUDIO_RATE),
  "-ac",
  "2",
  "-movflags",
  "+faststart",
  "-f",
  "mp4",
  request.output,
];

export const prepareMusicPreview = Effect.fn("Media.prepareMusicPreview")(
  function* prepareMusicPreview(
    request: MusicPreviewRequest,
    onProgress: (fraction: number) => Effect.Effect<void>
  ) {
    const failed = (message: string) =>
      new MediaFailed({
        file: request.input,
        message: `ffmpeg could not make a preview copy of the music ${request.input}: ${message}. Fix: check that the file plays and that ffmpeg is on PATH, then pick the music again.`,
        tool: "ffmpeg",
      });

    const { code, stderr } = yield* runFfmpeg(
      musicPreviewArgs(request),
      request.durationUs,
      onProgress
    ).pipe(Effect.mapError((cause) => failed(cause.message)));

    if (code !== ChildProcessSpawner.ExitCode(0)) {
      return yield* failed(
        `it exited with code ${code}${stderr.trim() === "" ? "" : `: ${lastLines(stderr)}`}`
      );
    }

    return request.output;
  }
);
