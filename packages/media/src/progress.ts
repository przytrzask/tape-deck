import { Option, Stream } from "effect";

export interface FfmpegProgress {
  readonly done: boolean;
  readonly outTimeUs: number;
}

interface ProgressBlock {
  readonly outTimeUs: number;
}

const OUT_TIME = /^out_time_us=(?<value>-?\d+)$/u;

const PROGRESS = /^progress=(?<value>\w+)$/u;

export const PROGRESS_ARGS = ["-progress", "pipe:1", "-nostats"] as const;

const step = (
  block: ProgressBlock,
  line: string
): readonly [ProgressBlock, Option.Option<FfmpegProgress>] => {
  const trimmed = line.trim();
  const outTime = OUT_TIME.exec(trimmed)?.groups?.value;

  if (outTime !== undefined) {
    return [{ outTimeUs: Math.max(0, Number(outTime)) }, Option.none()];
  }

  const progress = PROGRESS.exec(trimmed)?.groups?.value;

  if (progress !== undefined) {
    return [
      block,
      Option.some({ done: progress === "end", outTimeUs: block.outTimeUs }),
    ];
  }

  return [block, Option.none()];
};

export const parseProgress = <E, R>(
  lines: Stream.Stream<string, E, R>
): Stream.Stream<FfmpegProgress, E, R> =>
  lines.pipe(
    Stream.mapAccum(
      (): ProgressBlock => ({ outTimeUs: 0 }),
      (block, line) => {
        const [next, emitted] = step(block, line);

        return [next, Option.toArray(emitted)];
      }
    )
  );

export const progressFraction = (
  progress: FfmpegProgress,
  durationUs: number
) => {
  if (progress.done) {
    return 1;
  }

  if (durationUs <= 0) {
    return 0;
  }

  return Math.min(1, Math.max(0, progress.outTimeUs / durationUs));
};
