import { CameraClockFix } from "@tape-deck/domain";
import type {
  CameraValue,
  ClockFixInput,
  TripClockValue,
} from "@tape-deck/domain";
import { DateTime, Match, Schema } from "effect";

export const TripClockFile = Schema.Struct({
  fixes: Schema.Array(CameraClockFix),
});

export type TripClockFileValue = typeof TripClockFile.Type;

export const withFix = (
  clock: TripClockFileValue,
  camera: CameraValue,
  fix: typeof ClockFixInput.Type
): TripClockFileValue => {
  const others = clock.fixes.filter((entry) => entry.camera !== camera);

  return Match.valueTags(fix, {
    Clear: () => ({ fixes: others }),
    RealStart: (realStart) => ({
      fixes: [...others, { camera, fix: realStart }],
    }),
    Shift: (shift) => ({ fixes: [...others, { camera, fix: shift }] }),
  });
};

export interface ShotClip {
  readonly camera: CameraValue;
  readonly shotAtUs: number;
}

export const clockShifts = (
  fixes: TripClockValue["fixes"],
  clips: readonly ShotClip[]
): ReadonlyMap<CameraValue, number> =>
  new Map(
    fixes.map(({ camera, fix }) => {
      const starts = clips.flatMap((clip) =>
        clip.camera === camera ? [clip.shotAtUs] : []
      );

      return [
        camera,
        Match.valueTags(fix, {
          RealStart: ({ realStart }) =>
            starts.length === 0
              ? 0
              : DateTime.toEpochMillis(realStart) * 1000 - Math.min(...starts),
          Shift: ({ shiftUs }) => shiftUs,
        }),
      ] as const;
    })
  );
