import { Effect } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { MediaFailed } from "./media-failed.js";

export const THUMBNAIL_POINTS = [15, 50, 85] as const;

export type ThumbnailPoint = (typeof THUMBNAIL_POINTS)[number];

export const THUMBNAIL_EDGE = 320;

export const thumbnailName = (point: ThumbnailPoint) => `thumb-${point}.jpg`;

export interface ThumbnailRequest {
  readonly durationUs: number;
  readonly input: string;
  readonly output: string;
  readonly point: ThumbnailPoint;
}

const secondsArg = (us: number) => (us / 1_000_000).toFixed(3);

export const thumbnailCommand = ({
  durationUs,
  input,
  output,
  point,
}: ThumbnailRequest) =>
  ChildProcess.make("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-ss",
    secondsArg(Math.floor((durationUs * point) / 100)),
    "-i",
    input,
    "-frames:v",
    "1",
    "-vf",
    `scale='if(gt(iw,ih),${THUMBNAIL_EDGE},-2)':'if(gt(iw,ih),-2,${THUMBNAIL_EDGE})'`,
    "-q:v",
    "4",
    "-update",
    "1",
    output,
  ]);

export const makeThumbnail = Effect.fn("Media.makeThumbnail")(
  function* makeThumbnail(request: ThumbnailRequest) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const failed = (message: string) =>
      new MediaFailed({
        file: request.input,
        message: `ffmpeg could not make the ${request.point} % thumbnail of ${request.input}: ${message}. Fix: check that the file plays and that ffmpeg is on PATH.`,
        tool: "ffmpeg",
      });

    const code = yield* spawner
      .exitCode(thumbnailCommand(request))
      .pipe(Effect.mapError((cause) => failed(cause.message)));

    if (code !== ChildProcessSpawner.ExitCode(0)) {
      return yield* failed(`exit code ${code}`);
    }

    return request.output;
  }
);
