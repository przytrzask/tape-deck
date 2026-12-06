import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { stampText } from "../src/datestamp.js";
import { EFFECT_IDS, defaultParams, paramsSchema } from "../src/effects.js";
import { Look, lookFromSteps } from "../src/look.js";

const wire = Schema.fromJsonString(Schema.toCodecJson(Look));

const same = Schema.toEquivalence(Look);

describe("effects and looks", () => {
  it.effect(
    "default params of every effect pass that effect's param schema",
    () =>
      Effect.all(
        EFFECT_IDS.map((effectId) =>
          Schema.decodeEffect(paramsSchema(effectId))(defaultParams(effectId))
        )
      )
  );

  it.effect("reject a param outside its slider range", () =>
    Effect.gen(function* rejectsOutOfRange() {
      const result = yield* Schema.decodeEffect(paramsSchema("vhs-tape"))({
        ...defaultParams("vhs-tape"),
        bleed: 31,
      }).pipe(Effect.flip);

      expect(String(result)).toContain("bleed");
    })
  );

  it.effect.prop(
    "a look survives the JSON wire unchanged, overlay asset included",
    { look: Look },
    ({ look }) =>
      Effect.gen(function* roundTrips() {
        const text = yield* Schema.encodeEffect(wire)(look);

        expect(same(yield* Schema.decodeEffect(wire)(text), look)).toBe(true);
      }),
    { arbitrary: { runs: 50 } }
  );

  it("numbers the instances of a built look from the first uid on", () => {
    const look = lookFromSteps(
      [{ effectId: "overlay", overlay: "vhs-play08" }, { effectId: "overlay" }],
      7
    );

    expect(look.effects.map((effect) => effect.uid)).toEqual([7, 8]);
  });
});

describe("stampText", () => {
  const wallUs = Date.UTC(2026, 0, 14, 15, 4, 9) * 1000;

  it("writes the camcorder date and 12-hour time in each style", () => {
    expect(stampText(wallUs, 0)).toEqual({
      bottom: ["PM 3:04:09", "JAN. 14 2026"],
      top: [],
    });
    expect(stampText(wallUs, 1)).toEqual({ bottom: ["JAN. 14 2026"], top: [] });
    expect(stampText(wallUs, 2)).toEqual({ bottom: [], top: ["PLAY ▶"] });
    expect(stampText(wallUs, 3)).toEqual({
      bottom: ["JAN. 14 2026"],
      top: ["PLAY ▶"],
    });
  });

  it("reads midnight as 12 AM", () => {
    expect(stampText(Date.UTC(2000, 1, 3, 0, 0, 1) * 1000, 0).bottom).toEqual([
      "AM 12:00:01",
      "FEB. 3 2000",
    ]);
  });
});
