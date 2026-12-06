import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path } from "effect";

import { FIXTURE, GOLDEN_CASES, goldenFile } from "./support/cases.ts";
import { GPU_TESTS } from "./support/gpu.ts";
import { Harness } from "./support/harness.ts";
import { comparePixels, decodePng } from "./support/png.ts";

const MAX_LEVEL_STEP = 1;

const MAX_PIXELS_OVER_ONE_LEVEL = 0.001;

describe.skipIf(!GPU_TESTS)("engine pixel goldens", () => {
  it.layer(Layer.merge(Harness.layer(), NodeServices.layer))(
    "through TestFrames",
    (test) => {
      test.effect("render on a real GPU, not a software rasteriser", () =>
        Effect.gen(function* rendersOnGpu() {
          const harness = yield* Harness;

          expect(harness.renderer).not.toMatch(
            /swiftshader|llvmpipe|software/iu
          );
        })
      );

      for (const golden of GOLDEN_CASES) {
        test.effect(
          `${golden.label} matches its ${golden.origin === "poc" ? "POC" : "engine"} goldens at frames ${FIXTURE.frames.join(", ")}`,
          () =>
            Effect.gen(function* matchesGoldens() {
              const harness = yield* Harness;
              const fs = yield* FileSystem.FileSystem;
              const path = yield* Path.Path;

              const shots = yield* harness.render({
                frames: FIXTURE.frames,
                steps: golden.steps,
              });

              for (const [index, frame] of FIXTURE.frames.entries()) {
                const expected = decodePng(
                  yield* fs.readFile(
                    path.join(
                      import.meta.dirname,
                      "goldens",
                      goldenFile(golden.id, frame)
                    )
                  )
                );

                const shot = shots[index];

                expect(shot, `frame ${frame} was rendered`).toBeDefined();

                if (shot !== undefined) {
                  const diff = comparePixels(shot, expected);

                  expect(
                    diff.overOneLevel,
                    `${goldenFile(golden.id, frame)}: share of pixels more than ${MAX_LEVEL_STEP} level off (worst ${diff.maxLevel})`
                  ).toBeLessThanOrEqual(MAX_PIXELS_OVER_ONE_LEVEL);
                }
              }
            })
        );
      }
    }
  );
});
