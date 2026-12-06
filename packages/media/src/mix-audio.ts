import { AUDIO_RATE } from "@tape-deck/domain";
import { Effect } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { MediaFailed } from "./media-failed.js";
import { lastLines, runFfmpeg } from "./prepare.js";
import { PROGRESS_ARGS } from "./progress.js";

export interface MixSound {
  readonly file: string;
  readonly fromUs: number;
}

export interface MixSegment {
  readonly endUs: number;
  readonly gain: number;
  readonly sound: MixSound | null;
  readonly startUs: number;
}

export interface MixMusic {
  readonly durationUs: number;
  readonly file: string;
  readonly gain: number;
}

export interface MixRequest {
  readonly music?: MixMusic | null;
  readonly output: string;
  readonly samples: number;
  readonly segments: readonly MixSegment[];
  readonly video: string;
}

export const AUDIO_BITRATE = "192k";

export const MUSIC_FADE_US = 3_000_000;

const sampleAt = (us: number) => Math.round((us * AUDIO_RATE) / 1_000_000);

const FORMAT = `aformat=sample_fmts=fltp:sample_rates=${AUDIO_RATE}:channel_layouts=stereo`;

const silence = (samples: number) =>
  `anullsrc=r=${AUDIO_RATE}:cl=stereo,atrim=end_sample=${samples}`;

const gainText = (gain: number) => String(Math.round(gain * 10_000) / 10_000);

const audible = (segment: MixSegment) =>
  segment.sound !== null && segment.gain > 0;

const musicOf = (request: MixRequest) =>
  request.music !== undefined &&
  request.music !== null &&
  request.music.gain > 0 &&
  request.music.durationUs > 0
    ? request.music
    : undefined;

export interface MusicSpan {
  readonly fadeSamples: number;
  readonly fadeStart: number;
  readonly playSamples: number;
}

export const musicSpan = (music: MixMusic, filmSamples: number): MusicSpan => {
  const playSamples = Math.max(
    0,
    Math.min(sampleAt(music.durationUs), filmSamples)
  );

  const fadeSamples = Math.min(
    sampleAt(MUSIC_FADE_US),
    Math.floor(playSamples / 2)
  );

  return { fadeSamples, fadeStart: playSamples - fadeSamples, playSamples };
};

export const mixInputs = (request: MixRequest): readonly string[] => {
  const music = musicOf(request);

  return [
    ...request.segments.flatMap((segment) =>
      audible(segment) && segment.sound !== null ? [segment.sound.file] : []
    ),
    ...(music === undefined ? [] : [music.file]),
  ];
};

const musicChain = (music: MixMusic, input: number, filmSamples: number) => {
  const span = musicSpan(music, filmSamples);

  const fade =
    span.fadeSamples > 0
      ? `,afade=t=out:ss=${span.fadeStart}:ns=${span.fadeSamples}`
      : "";

  return `[${input}:a]atrim=end_sample=${span.playSamples},asetpts=PTS-STARTPTS,${FORMAT},volume=${gainText(music.gain)}${fade},apad=whole_len=${filmSamples},atrim=end_sample=${filmSamples}[music]`;
};

export const mixFilter = (request: MixRequest) => {
  let input = 1;

  const parts = request.segments.map((segment, index) => {
    const samples = sampleAt(segment.endUs) - sampleAt(segment.startUs);

    if (!audible(segment) || segment.sound === null) {
      return `${silence(samples)}[s${index}]`;
    }

    const from = sampleAt(segment.sound.fromUs);
    const label = `[${input}:a]`;

    input += 1;

    return `${label}atrim=start_sample=${from}:end_sample=${from + samples},asetpts=PTS-STARTPTS,${FORMAT},volume=${gainText(segment.gain)},apad=whole_len=${samples},atrim=end_sample=${samples}[s${index}]`;
  });

  const ends = `apad=whole_len=${request.samples},atrim=end_sample=${request.samples}`;
  const music = musicOf(request);
  const clips = music === undefined ? "aout" : "clips";

  const clipSound =
    parts.length === 0
      ? [`${silence(request.samples)},${ends}[${clips}]`]
      : [
          ...parts,
          `${request.segments.map((_, index) => `[s${index}]`).join("")}concat=n=${parts.length}:v=0:a=1,${FORMAT},${ends}[${clips}]`,
        ];

  if (music === undefined) {
    return clipSound.join(";");
  }

  return [
    ...clipSound,
    musicChain(music, input, request.samples),
    `[clips][music]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,${FORMAT},${ends}[aout]`,
  ].join(";");
};

export const mixAudioArgs = (request: MixRequest): readonly string[] => [
  "-hide_banner",
  "-v",
  "error",
  "-y",
  ...PROGRESS_ARGS,
  "-i",
  request.video,
  ...mixInputs(request).flatMap((file) => ["-i", file]),
  "-filter_complex",
  mixFilter(request),
  "-map",
  "0:v:0",
  "-map",
  "[aout]",
  "-c:v",
  "copy",
  "-c:a",
  "aac",
  "-b:a",
  AUDIO_BITRATE,
  "-ar",
  String(AUDIO_RATE),
  "-movflags",
  "+faststart",
  "-f",
  "mp4",
  request.output,
];

export const mixAudio = Effect.fn("Media.mixAudio")(function* mixAudio(
  request: MixRequest,
  onProgress: (fraction: number) => Effect.Effect<void>
) {
  const failed = (message: string) =>
    new MediaFailed({
      file: request.output,
      message: `ffmpeg could not mix the film's sound into ${request.output}: ${message}. Fix: check that ffmpeg is on PATH and the data folder has free space, then export again.`,
      tool: "ffmpeg",
    });

  const { code, stderr } = yield* runFfmpeg(
    mixAudioArgs(request),
    Math.round((request.samples * 1_000_000) / AUDIO_RATE),
    onProgress
  ).pipe(Effect.mapError((cause) => failed(cause.message)));

  if (code !== ChildProcessSpawner.ExitCode(0)) {
    return yield* failed(
      `it exited with code ${code}${stderr.trim() === "" ? "" : `: ${lastLines(stderr)}`}`
    );
  }

  return request.output;
});
