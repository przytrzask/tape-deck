import { describe, expect, it } from "@effect/vitest";
import { TitleStyle } from "@tape-deck/domain";
import type { TitleMoment } from "@tape-deck/domain";
import { Effect, Schema } from "effect";

import { revealTitle } from "../src/titles/reveal.ts";
import type { TextUnits } from "../src/titles/reveal.ts";

const Reveal = Schema.Finite.check(
  Schema.isBetween({ maximum: 1, minimum: 0 })
);

const Time = Schema.Int.check(
  Schema.isBetween({ maximum: 60_000_000, minimum: 0 })
);

const UNITS: TextUnits = {
  lineOf: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  lines: 2,
  wordOf: [0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3, 3],
  words: 4,
};

const coming = (reveal: number): TitleMoment => ({
  elapsedUs: Math.round(reveal * 600_000),
  phase: reveal >= 1 ? "hold" : "in",
  reveal,
});

const shown = (style: typeof TitleStyle.Type, reveal: number, tUs = 0) =>
  revealTitle(style, coming(reveal), tUs, 1, UNITS).glyphs.reduce(
    (sum, glyph) => sum + glyph.alpha,
    0
  );

describe("title reveal", () => {
  it.effect.prop(
    "shows every character fully and in place while the title holds",
    { style: TitleStyle, t: Time },
    ({ style, t }) =>
      Effect.sync(() => {
        const reveal = revealTitle(style, coming(1), t, 7, UNITS);

        expect(reveal.shiftX).toBe(0);
        expect(
          reveal.glyphs.every(
            (glyph) =>
              glyph.alpha === 1 && glyph.lift === 0 && glyph.scale === 1
          )
        ).toBe(true);
      })
  );

  it.effect.prop(
    "shows nothing at the very start, and more of the title the further it has come in (FLICKER aside)",
    {
      a: Reveal,
      b: Reveal,
      style: TitleStyle.pipe(
        Schema.check(Schema.makeFilter((style) => style !== "FLICKER"))
      ),
    },
    ({ a, b, style }) =>
      Effect.sync(() => {
        const [low, high] = a <= b ? [a, b] : [b, a];

        expect(shown(style, 0)).toBe(0);
        expect(shown(style, high)).toBeGreaterThanOrEqual(
          shown(style, low) - 1e-9
        );
      })
  );

  it.effect.prop(
    "is a function of film time alone, so a preview frame and an export frame agree",
    { reveal: Reveal, style: TitleStyle, t: Time },
    ({ reveal, style, t }) =>
      Effect.sync(() => {
        expect(revealTitle(style, coming(reveal), t, 3, UNITS)).toEqual(
          revealTitle(style, coming(reveal), t, 3, UNITS)
        );
      })
  );

  it("types characters one by one behind a cursor", () => {
    const half = revealTitle("TYPEWRITER", coming(0.5), 0, 1, UNITS);

    expect(half.glyphs.filter((glyph) => glyph.alpha === 1)).toHaveLength(9);
    expect(half.cursorAfter).toBe(9);
  });
});
