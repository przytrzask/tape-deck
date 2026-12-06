import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";

import { MAX_ANSWER_BYTES, byteRange } from "../src/playwright-renderer.ts";

const Size = Schema.Int.check(Schema.isBetween({ maximum: 4e9, minimum: 1 }));

describe("routed byte ranges", () => {
  it.prop(
    "every answer starts where asked, stays inside the file and is at most 8 MiB, so no answer overflows the DevTools pipe",
    {
      endFraction: Schema.Finite.check(
        Schema.isBetween({ maximum: 1, minimum: 0 })
      ),
      open: Schema.Boolean,
      size: Size,
      startFraction: Schema.Finite.check(
        Schema.isBetween({ maximum: 1, minimum: 0 })
      ),
    },
    ({ endFraction, open, size, startFraction }) => {
      const start = Math.max(0, Math.floor(startFraction * (size - 1)));
      const end = Math.max(start, Math.floor(endFraction * (size - 1)));
      const range = byteRange(`bytes=${start}-${open ? "" : end}`, size);

      expect(range?.start).toBe(start);
      expect((range?.end ?? 0) - start + 1).toBeLessThanOrEqual(
        MAX_ANSWER_BYTES
      );
      expect(range?.end).toBeLessThanOrEqual(open ? size - 1 : end);
      expect(range?.end).toBe(
        Math.min(open ? size - 1 : end, start + MAX_ANSWER_BYTES - 1)
      );
    }
  );

  it("reads no range when the header is not a byte range", () => {
    expect(byteRange("", 100)).toBeUndefined();
    expect(byteRange("items=0-1", 100)).toBeUndefined();
  });
});
