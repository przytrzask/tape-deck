import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { GOLDEN_CASES, TRANSITION_CASES } from "./support/cases.ts";
import { GPU_TESTS } from "./support/gpu.ts";
import { Harness } from "./support/harness.ts";
import { comparePixels } from "./support/png.ts";
import type { Rgba } from "./support/png.ts";

const identical = (left: Rgba | undefined, right: Rgba | undefined) =>
  left !== undefined &&
  right !== undefined &&
  comparePixels(left, right).maxLevel === 0;

const ghostCases = GOLDEN_CASES.filter((golden) =>
  golden.steps.some((step) => step.effectId === "ghost")
);

describe.skipIf(!GPU_TESTS)("engine repeatability", () => {
  it.layer(Harness.layer())("renderAt is a function of film time", (test) => {
    for (const golden of GOLDEN_CASES) {
      test.effect(
        `${golden.label}: the same tUs twice gives the same pixels`,
        () =>
          Effect.gen(function* rendersTwice() {
            const harness = yield* Harness;

            const [first, second, afterSeeking] = yield* harness
              .render({
                cutFrame: golden.cutFrame,
                frames: [45, 45, 90, 12, 45],
                steps: golden.steps,
              })
              .pipe(Effect.map((shots) => [shots[0], shots[1], shots[4]]));

            expect(identical(first, second)).toBe(true);
            expect(identical(first, afterSeeking)).toBe(true);
          })
      );
    }

    for (const golden of ghostCases) {
      test.effect(
        `${golden.label}: playing up to a frame gives the trail a cold seek gives`,
        () =>
          Effect.gen(function* playsIntoSeek() {
            const harness = yield* Harness;

            for (const target of [31, 45, 64, 90]) {
              const played = yield* harness.render({
                frames: Array.from({ length: target + 1 }, (_, frame) => frame),
                steps: golden.steps,
              });

              const [cold] = yield* harness.render({
                frames: [target],
                steps: golden.steps,
              });

              expect(identical(played.at(-1), cold), `frame ${target}`).toBe(
                true
              );
            }
          })
      );
    }

    for (const transition of TRANSITION_CASES) {
      test.effect(
        `${transition.label}: the same moment of a transition twice gives the same pixels`,
        () =>
          Effect.gen(function* transitionsTwice() {
            const harness = yield* Harness;

            const shots = yield* harness.renderTransition({
              progress: [0.5, 0.5, 0.1, 0.9, 0.5],
              secondSteps: transition.secondSteps,
              steps: transition.steps,
              transition: transition.transition,
            });

            expect(identical(shots[0], shots[1])).toBe(true);
            expect(identical(shots[0], shots[4])).toBe(true);
          })
      );
    }

    test.effect("FADE is black at the cut", () =>
      Effect.gen(function* fadesToBlack() {
        const harness = yield* Harness;

        const [atCut] = yield* harness.renderTransition({
          progress: [0.5],
          steps: [],
          transition: "FADE",
        });

        expect(
          atCut?.data.every((value, index) => index % 4 === 3 || value === 0)
        ).toBe(true);
      })
    );

    test.effect(
      "DIGITAL GLITCH holds each pattern for HOLD frames, then draws a new one",
      () =>
        Effect.gen(function* holdsSeed() {
          const harness = yield* Harness;
          const field = { effectId: "bare-raster", params: { picture: 0 } };

          const [plain] = yield* harness.render({
            frames: [45],
            steps: [field],
          });

          const shots = yield* harness.render({
            frames: [45, 46, 47, 48],
            steps: [
              field,
              { effectId: "digital-glitch", params: { amount: 1, step: 3 } },
            ],
          });

          expect(identical(shots[0], plain)).toBe(false);
          expect(identical(shots[0], shots[1])).toBe(true);
          expect(identical(shots[1], shots[2])).toBe(true);
          expect(identical(shots[2], shots[3])).toBe(false);
        })
    );

    test.effect("CHROMA GHOST leaves a trail of earlier frames", () =>
      Effect.gen(function* leavesTrail() {
        const harness = yield* Harness;

        const steps = [
          { effectId: "ghost", params: { decay: 0.9, drift: 0, split: 0 } },
        ];

        const [withTrail] = yield* harness.render({ frames: [45], steps });

        const [noTrail] = yield* harness.render({
          frames: [45],
          steps: [
            { effectId: "ghost", params: { decay: 0, drift: 0, split: 0 } },
          ],
        });

        expect(identical(withTrail, noTrail)).toBe(false);
      })
    );
  });
});
