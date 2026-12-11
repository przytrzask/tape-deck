import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { frameIndexAt, frameTimeUs } from "@tape-deck/domain";
import {
  FIXTURE,
  GOLDENS_DIR,
  GOLDEN_CASES,
  GPU_TESTS,
  Harness,
  decodePng,
  goldenFile,
  toRgba,
} from "@tape-deck/engine/testing";
import type { Rgba } from "@tape-deck/engine/testing";
import { Effect, FileSystem, Layer, Path, Schema } from "effect";

const MIN_PSNR_DB = 26;

const MIN_MARGIN_DB = 0.5;

const NEIGHBOURS = new Map<number, readonly number[]>([
  [0, [1]],
  [45, [44, 46]],
  [90, [89]],
]);

const BOUNDARY_FRAMES = [0, 1, 29, 30, 44, 45, 46, 89, 90];

const ExportShots = Schema.Struct({
  missed: Schema.Int,
  shots: Schema.Array(Schema.String),
});

const psnr = (actual: Rgba, expected: Rgba) => {
  let squared = 0;
  let samples = 0;

  for (let at = 0; at < actual.data.length; at += 4) {
    for (let channel = 0; channel < 3; channel += 1) {
      const difference =
        (actual.data[at + channel] ?? 0) - (expected.data[at + channel] ?? 0);

      squared += difference * difference;
      samples += 1;
    }
  }

  const mse = squared / Math.max(1, samples);

  return mse === 0 ? Number.POSITIVE_INFINITY : 10 * Math.log10(255 ** 2 / mse);
};

const HarnessWithExport = Harness.layer({
  pages: [`${import.meta.dirname}/harness/export-page.ts`],
});

describe.skipIf(!GPU_TESTS)("ExportFrames", () => {
  it.layer(Layer.merge(HarnessWithExport, NodeServices.layer))(
    "on an H.264 copy of the engine's TestFrames fixture clip",
    (test) => {
      test.effect(
        "decodes the frame that shows at each moment, on both sides of every frame boundary",
        () =>
          Effect.gen(function* decodesExactFrames() {
            const harness = yield* Harness;

            const moments = BOUNDARY_FRAMES.flatMap((frame) => [
              frameTimeUs(FIXTURE.fps, frame),
              frameTimeUs(FIXTURE.fps, frame + 1) - 1,
            ]);

            const nearest = yield* harness.call(
              Schema.Array(Schema.Int),
              `tapeDeckExport.nearestFrames(${JSON.stringify(moments)})`
            );

            expect(nearest).toEqual(
              moments.map((us) => frameIndexAt(FIXTURE.fps, us))
            );
          })
      );

      for (const golden of GOLDEN_CASES.filter(
        (one) => one.cutFrame === undefined
      )) {
        test.effect(
          `${golden.label} matches its engine goldens at frames ${FIXTURE.frames.join(", ")} better than the frames next to them`,
          () =>
            Effect.gen(function* matchesGoldens() {
              const harness = yield* Harness;
              const fs = yield* FileSystem.FileSystem;
              const path = yield* Path.Path;

              const rendered = yield* harness.call(
                ExportShots,
                `tapeDeckExport.render(${JSON.stringify({ frames: FIXTURE.frames, steps: golden.steps })})`
              );

              expect(
                rendered.missed,
                "prepare(tUs) loaded every frame renderAt asked for"
              ).toBe(0);

              for (const [index, frame] of FIXTURE.frames.entries()) {
                const encoded = rendered.shots[index];

                const expected = decodePng(
                  yield* fs.readFile(
                    path.join(GOLDENS_DIR, goldenFile(golden.id, frame))
                  )
                );

                const neighbours = yield* harness.render({
                  frames: NEIGHBOURS.get(frame) ?? [],
                  steps: golden.steps,
                });

                expect(encoded, `frame ${frame} was rendered`).toBeDefined();

                if (encoded !== undefined) {
                  const shot = toRgba(encoded);
                  const score = psnr(shot, expected);

                  expect(
                    score,
                    `${goldenFile(golden.id, frame)}: PSNR against the golden`
                  ).toBeGreaterThanOrEqual(MIN_PSNR_DB);

                  for (const neighbour of neighbours) {
                    expect(
                      score - psnr(shot, neighbour),
                      `${goldenFile(golden.id, frame)}: closer to its golden than to the frame next to it`
                    ).toBeGreaterThanOrEqual(MIN_MARGIN_DB);
                  }
                }
              }
            })
        );
      }
    }
  );
});
