import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";

import {
  AUDIO_RATE,
  EXPORT_SIZES,
  exportFileName,
  exportNumberOf,
  filmFrames,
  filmSamples,
} from "../src/exports.js";
import { ASPECT_RATIO, frameTimeUs } from "../src/plan.js";

describe("export frames and sound", () => {
  it.prop(
    "an export holds every frame that starts inside the film and no other, and its sound lasts exactly as long",
    {
      durationUs: Schema.Int.check(
        Schema.isBetween({ maximum: 3_600_000_000, minimum: 1 })
      ),
      fps: Schema.Literals([25, 30, 60]),
    },
    ({ durationUs, fps }) => {
      const frames = filmFrames(durationUs, fps);

      expect(frameTimeUs(fps, frames - 1)).toBeLessThan(durationUs);
      expect(frameTimeUs(fps, frames)).toBeGreaterThanOrEqual(durationUs);
      expect(filmSamples(frames, fps) / AUDIO_RATE).toBeCloseTo(
        frames / fps,
        4
      );
    }
  );

  it("an empty film has no frames", () => {
    expect(filmFrames(0, 30)).toBe(0);
  });

  it.prop(
    "export file names round-trip their number",
    {
      number: Schema.Int.check(Schema.isBetween({ maximum: 1e6, minimum: 1 })),
    },
    ({ number }) => {
      expect(exportNumberOf(exportFileName("laax-2026", number))).toBe(number);
    }
  );

  it.prop(
    "every export size has the film's aspect, even sides and a short edge of 1080 or 2160",
    {
      aspect: Schema.Literals(["16:9", "4:3", "9:16"]),
      resolution: Schema.Literals(["1080p", "4K"]),
    },
    ({ aspect, resolution }) => {
      const size = EXPORT_SIZES[resolution][aspect];

      expect(size.width / size.height).toBeCloseTo(ASPECT_RATIO[aspect], 3);
      expect((size.width % 2) + (size.height % 2)).toBe(0);
      expect(Math.min(size.width, size.height)).toBe(
        resolution === "4K" ? 2160 : 1080
      );
    }
  );
});
