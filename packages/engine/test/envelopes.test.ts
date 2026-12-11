import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import {
  POWER_ON_FRAMES,
  degaussPeriod,
  degaussUniforms,
  LEAK_FLASH_FRAMES,
  leakUniforms,
  outBackSoft,
  outExpo,
  outQuart,
  powerOn,
  switchOnPeriod,
  switchOnUniforms,
  thump,
} from "../src/effects/envelopes.ts";

const Frame = Schema.Int.check(
  Schema.isBetween({ maximum: 1_000_000, minimum: 0 })
);

const Time = Schema.Finite.check(
  Schema.isBetween({ maximum: 10_000, minimum: 0 })
);

const Progress = Schema.Finite.check(
  Schema.isBetween({ maximum: 1, minimum: 0 })
);

const Settle = Schema.Int.check(Schema.isBetween({ maximum: 60, minimum: 4 }));

const Coil = Schema.Finite.check(Schema.isBetween({ maximum: 1, minimum: 0 }));

const SlowQuarters = Schema.Int.check(
  Schema.isBetween({ maximum: 32, minimum: 4 })
);

const Glow = Schema.Finite.check(Schema.isBetween({ maximum: 2, minimum: 0 }));

const RUNS = { arbitrary: { runs: 500 } };

const within = (value: number, low: number, high: number) =>
  Number.isFinite(value) && value >= low && value <= high;

describe("envelopes", () => {
  it.effect.prop(
    "each ease starts at 0, ends at 1 and never runs backwards",
    { from: Progress, to: Progress },
    ({ from, to }) =>
      Effect.sync(() => {
        const [low, high] = from <= to ? [from, to] : [to, from];

        for (const ease of [outExpo, outQuart]) {
          expect(ease(0)).toBe(0);
          expect(ease(1)).toBe(1);
          expect(ease(low)).toBeLessThanOrEqual(ease(high) + 1e-12);
        }

        expect(within(outBackSoft(low), 0, 1.1)).toBe(true);
      }),
    RUNS
  );

  it.effect.prop(
    "thump stays within upstream's bounds and is gone after its length",
    { len: Settle, t: Time },
    ({ len, t }) =>
      Effect.sync(() => {
        const fx = thump(t, len);

        expect(within(fx.degauss, 0, 0.45)).toBe(true);
        expect(within(fx.jitter, 0, 2)).toBe(true);
        expect(within(fx.snow, 0, 0.1)).toBe(true);
        expect(within(fx.ca, 0, 0.05)).toBe(true);

        if (t >= len) {
          expect(fx).toEqual({ ca: 0, degauss: 0, jitter: 0, snow: 0 });
        }
      }),
    RUNS
  );

  it.effect.prop(
    "powerOn stays within upstream's bounds and leaves the picture alone from frame 24",
    { t: Time },
    ({ t }) =>
      Effect.sync(() => {
        const fx = powerOn(t);

        expect(within(fx.openX, 0.0015, 1)).toBe(true);
        expect(within(fx.openY, 0.0015, 1.1)).toBe(true);
        expect(within(fx.gain, 0, 2.8)).toBe(true);
        expect(within(fx.raster, 0, 0.95)).toBe(true);
        expect(within(fx.snow, 0, 0.14)).toBe(true);
        expect(within(fx.bloom, 0, 0.45)).toBe(true);

        if (t >= POWER_ON_FRAMES) {
          expect(fx).toEqual({
            bloom: 0,
            gain: 1,
            openX: 1,
            openY: 1,
            raster: 0,
            snow: 0,
          });
        }
      }),
    RUNS
  );

  it.effect.prop(
    "DEGAUSS on REPEAT thumps again every period, whatever the clip",
    { clipFrame: Frame, coil: Coil, frame: Frame, len: Settle },
    ({ clipFrame, coil, frame, len }) =>
      Effect.sync(() => {
        const params = { p_coil: coil, p_len: len, p_when: 1 };

        expect(degaussUniforms({ clipFrame, fps: 30, frame }, params)).toEqual(
          degaussUniforms(
            { clipFrame: 0, fps: 30, frame: frame + degaussPeriod(len) },
            params
          )
        );
      }),
    RUNS
  );

  it.effect.prop(
    "DEGAUSS at CLIP START thumps once, from the clip's first frame",
    { clipFrame: Frame, coil: Coil, frame: Frame, len: Settle },
    ({ clipFrame, coil, frame, len }) =>
      Effect.sync(() => {
        const params = { p_coil: coil, p_len: len, p_when: 0 };
        const fx = degaussUniforms({ clipFrame, fps: 30, frame }, params);

        expect(fx).toEqual(
          degaussUniforms({ clipFrame, fps: 30, frame: 0 }, params)
        );

        expect(within(fx.e_degauss ?? Number.NaN, 0, coil)).toBe(true);

        if (clipFrame >= len) {
          expect(Object.values(fx).every((value) => value === 0)).toBe(true);
        }
      }),
    RUNS
  );

  it.effect.prop(
    "SWITCH-ON on REPEAT comes on again every period, whatever the clip",
    { clipFrame: Frame, frame: Frame, quarters: SlowQuarters, raster: Glow },
    ({ clipFrame, frame, quarters, raster }) =>
      Effect.sync(() => {
        const slow = quarters / 4;
        const params = { p_raster: raster, p_slow: slow, p_when: 1 };

        expect(switchOnUniforms({ clipFrame, fps: 30, frame }, params)).toEqual(
          switchOnUniforms(
            { clipFrame: 0, fps: 30, frame: frame + switchOnPeriod(slow) },
            params
          )
        );
      }),
    RUNS
  );

  it.effect.prop(
    "SWITCH-ON at CLIP START is dark on the clip's first frame and done after SLOWER × 24 frames",
    { clipFrame: Frame, frame: Frame, quarters: SlowQuarters, raster: Glow },
    ({ clipFrame, frame, quarters, raster }) =>
      Effect.sync(() => {
        const slow = quarters / 4;
        const params = { p_raster: raster, p_slow: slow, p_when: 0 };

        const at = (clip: number) =>
          switchOnUniforms({ clipFrame: clip, fps: 30, frame }, params);

        expect(at(0).e_gain).toBe(0);
        expect(within(at(clipFrame).e_raster ?? Number.NaN, 0, 2 * 0.95)).toBe(
          true
        );

        if (clipFrame >= POWER_ON_FRAMES * slow) {
          expect(
            Object.fromEntries(
              Object.entries(at(clipFrame)).map(([key, value]) => [
                key,
                value + 0,
              ])
            )
          ).toEqual({
            e_bloom: 0,
            e_gain: 1,
            e_openx: 1,
            e_openy: 1,
            e_raster: 0,
            e_snow: 0,
          });
        }
      }),
    RUNS
  );

  it.effect.prop(
    "LIGHT LEAK draws a new leak each second; FLASH is gone after 6 frames and HELD stays",
    { amount: Coil, frame: Frame, fps: Schema.Literals([24, 25, 30, 60]) },
    ({ amount, fps, frame }) =>
      Effect.sync(() => {
        const at = { clipFrame: 0, fps, frame };
        const flash = leakUniforms(at, { p_amount: amount, p_rhythm: 0 });
        const held = leakUniforms(at, { p_amount: amount, p_rhythm: 1 });
        const into = frame % fps;

        expect(flash.e_seed).toBe(Math.floor(frame / fps));
        expect(held).toEqual({ e_leak: amount, e_seed: flash.e_seed });
        expect(within(flash.e_leak ?? Number.NaN, 0, amount)).toBe(true);

        if (into === 0) {
          expect(flash.e_leak).toBe(amount);
        }

        if (into >= LEAK_FLASH_FRAMES) {
          expect(Math.abs(flash.e_leak ?? Number.NaN)).toBe(0);
        }
      }),
    RUNS
  );
});
