import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import {
  FrameRing,
  MAX_GHOST_FRAMES,
  ghostDepth,
  ghostWindowStart,
} from "../src/history.ts";

const Decay = Schema.Finite.check(
  Schema.isBetween({ maximum: 0.97, minimum: 0 })
);

const Frame = Schema.Int.check(
  Schema.isBetween({ maximum: 1_000_000, minimum: 0 })
);

describe("CHROMA GHOST history", () => {
  it.effect.prop(
    "keeps enough frames for the trail to fade below one level, up to the cap",
    { decay: Decay },
    ({ decay }) =>
      Effect.sync(() => {
        const depth = ghostDepth(decay);

        expect(depth).toBeGreaterThanOrEqual(1);
        expect(depth).toBeLessThanOrEqual(MAX_GHOST_FRAMES);

        if (depth < MAX_GHOST_FRAMES) {
          expect(decay ** depth * 255).toBeLessThanOrEqual(1.000001);
        }
      }),
    { arbitrary: { runs: 500 } }
  );

  it.effect.prop(
    "folds every frame over at least K and at most 2K − 1 earlier frames",
    { decay: Decay, frame: Frame },
    ({ decay, frame }) =>
      Effect.sync(() => {
        const depth = ghostDepth(decay);
        const start = ghostWindowStart(frame, depth);

        expect(frame - start).toBeGreaterThanOrEqual(depth);
        expect(frame - start).toBeLessThanOrEqual(2 * depth - 1);
      }),
    { arbitrary: { runs: 500 } }
  );

  it.effect.prop(
    "shares one window start across a block, so playback can fold one frame at a time",
    { decay: Decay, frame: Frame },
    ({ decay, frame }) =>
      Effect.sync(() => {
        const depth = ghostDepth(decay);
        const next = frame + 1;
        const sameBlock = next % depth !== 0;

        expect(
          ghostWindowStart(next, depth) === ghostWindowStart(frame, depth)
        ).toBe(sameBlock);
      }),
    { arbitrary: { runs: 500 } }
  );
});

describe("FrameRing", () => {
  it.effect.prop(
    "keeps the newest frames up to its capacity and hands every value it drops to evict",
    {
      capacity: Schema.Int.check(Schema.isBetween({ maximum: 16, minimum: 1 })),
      frames: Schema.Array(
        Schema.Int.check(Schema.isBetween({ maximum: 40, minimum: 0 }))
      ),
    },
    ({ capacity, frames }) =>
      Effect.sync(() => {
        const evicted: { readonly frame: number }[] = [];

        const ring = new FrameRing<{ readonly frame: number }>(
          capacity,
          (value) => {
            evicted.push(value);
          }
        );

        for (const frame of frames) {
          ring.put(frame, { frame });
        }

        const newest = [...new Set([...frames].toReversed())].slice(
          0,
          capacity
        );

        const kept = [...new Set(frames)].filter(
          (frame) => ring.get(frame) !== undefined
        );

        expect(kept.toSorted((left, right) => left - right)).toEqual(
          newest.toSorted((left, right) => left - right)
        );
        expect(evicted.length + kept.length).toBe(frames.length);
      }),
    { arbitrary: { runs: 300 } }
  );
});
