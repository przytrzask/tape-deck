import { describe, expect, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";

import { DEFAULT_STAMP_WALL_US } from "../src/datestamp.js";
import { lookFromSteps } from "../src/look.js";
import {
  frameIndexAt,
  frameTimeUs,
  planFilm,
  segmentsAt,
} from "../src/plan.js";
import type { PlanClip } from "../src/plan.js";

const ClipRange = Schema.Struct({
  inUs: Schema.Int.check(Schema.isBetween({ maximum: 5_000_000, minimum: 0 })),
  lengthUs: Schema.Int.check(
    Schema.isBetween({ maximum: 20_000_000, minimum: 1 })
  ),
});

const Clips = Schema.Array(ClipRange).check(Schema.isMinLength(1));

const filmLook = lookFromSteps([{ effectId: "vhs-tape" }]);

const ownLook = lookFromSteps([{ effectId: "crt" }], 10);

const toClips = (ranges: typeof Clips.Type): readonly PlanClip[] =>
  ranges.map((range, index) => ({
    id: `clip-${index}`,
    inUs: range.inUs,
    look: index % 2 === 1 ? Option.some(ownLook) : Option.none(),
    outUs: range.inUs + range.lengthUs,
    source: `trip/file-${index}.mp4`,
  }));

const plan = (ranges: typeof Clips.Type) =>
  planFilm({
    clips: toClips(ranges),
    fps: 30,
    framing: "fill",
    look: filmLook,
  });

describe("planFilm and segmentsAt", () => {
  it.effect.prop(
    "lay clips end to end, so the film lasts the sum of out − in",
    { ranges: Clips },
    ({ ranges }) =>
      Effect.sync(() => {
        const film = plan(ranges);
        const total = ranges.reduce((sum, range) => sum + range.lengthUs, 0);

        expect(film.durationUs).toBe(total);
        expect(film.segments.map((segment) => segment.clipId)).toEqual(
          ranges.map((_, index) => `clip-${index}`)
        );
      }),
    { arbitrary: { runs: 200 } }
  );

  it.effect.prop(
    "answer the clip that starts at a cut and the one that ends just before it",
    { ranges: Clips },
    ({ ranges }) =>
      Effect.sync(() => {
        const film = plan(ranges);

        for (const [index, segment] of film.segments.entries()) {
          const range = ranges[index];
          const [atStart] = segmentsAt(film, segment.startUs);
          const [atLast] = segmentsAt(film, segment.endUs - 1);

          expect(atStart?.segment.clipId).toBe(`clip-${index}`);
          expect(atStart?.sourceUs).toBe(range?.inUs);
          expect(atLast?.segment.clipId).toBe(`clip-${index}`);
          expect(atLast?.sourceUs).toBe(
            (range?.inUs ?? 0) + (range?.lengthUs ?? 0) - 1
          );
        }

        expect(segmentsAt(film, -1)).toEqual([]);
        expect(segmentsAt(film, film.durationUs)).toEqual([]);
      }),
    { arbitrary: { runs: 200 } }
  );

  it.effect.prop(
    "give a clip its own look and every other clip the film look",
    { ranges: Clips },
    ({ ranges }) =>
      Effect.sync(() => {
        for (const segment of plan(ranges).segments) {
          expect(segment.look).toBe(
            segment.index % 2 === 1 ? ownLook : filmLook
          );
        }
      })
  );

  it("drops clips with no length and keeps the cuts of the rest", () => {
    const film = planFilm({
      clips: [
        {
          id: "a",
          inUs: 0,
          look: Option.none(),
          outUs: 1_000_000,
          source: "t/a",
        },
        { id: "b", inUs: 500, look: Option.none(), outUs: 500, source: "t/b" },
        {
          id: "c",
          inUs: 0,
          look: Option.none(),
          outUs: 2_000_000,
          source: "t/c",
        },
      ],
      fps: 25,
      framing: "fit",
      look: filmLook,
    });

    expect(
      film.segments.map((segment) => [segment.clipId, segment.startUs])
    ).toEqual([
      ["a", 0],
      ["c", 1_000_000],
    ]);
  });

  it("stamps a clip with its wall-clock start, or the 1994 default without one", () => {
    const film = planFilm(
      {
        clips: toClips([
          { inUs: 0, lengthUs: 10 },
          { inUs: 0, lengthUs: 10 },
        ]),
        fps: 30,
        framing: "fill",
        look: filmLook,
      },
      (source) => ({
        wallStartUs:
          source === "trip/file-0.mp4"
            ? Option.some(1_700_000_000_000_000)
            : Option.none(),
      })
    );

    expect(film.segments.map((segment) => segment.wallStartUs)).toEqual([
      1_700_000_000_000_000,
      DEFAULT_STAMP_WALL_US,
    ]);
  });

  it.effect.prop(
    "map a frame's own start time back to that frame at every frame rate",
    {
      fps: Schema.Literals([25, 30, 60]),
      frame: Schema.Int.check(
        Schema.isBetween({ maximum: 1_000_000, minimum: 0 })
      ),
    },
    ({ fps, frame }) =>
      Effect.sync(() => {
        expect(frameIndexAt(fps, frameTimeUs(fps, frame))).toBe(frame);
      }),
    { arbitrary: { runs: 500 } }
  );
});
