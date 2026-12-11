import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path } from "effect";

import {
  GREEN_SCREEN_CARD,
  SCREEN_GREEN,
  greenScreenCard,
} from "../src/frames.ts";
import {
  GOLDEN_CASES,
  TITLE_CASES,
  TITLE_FIXTURE,
  TITLE_PROGRESS,
  TRANSITION_CASES,
  TRANSITION_PROGRESS,
  caseFrames,
  goldenFile,
  titleFile,
  titleTimeUs,
  transitionFile,
} from "./support/cases.ts";
import { GPU_TESTS } from "./support/gpu.ts";
import { Harness } from "./support/harness.ts";
import { comparePixels, decodePng } from "./support/png.ts";
import type { Rgba } from "./support/png.ts";

const MAX_LEVEL_STEP = 1;

const MAX_PIXELS_OVER_ONE_LEVEL = 0.001;

const FILM = [28, 18, 12] as const;

const column = (shot: Rgba, x: number) =>
  Array.from({ length: shot.height }, (_, y) => {
    const at = (y * shot.width + x) * 4;

    return [shot.data[at] ?? 0, shot.data[at + 1] ?? 0, shot.data[at + 2] ?? 0];
  });

const worstChannelGap = (
  left: readonly (readonly number[])[],
  right: readonly (readonly number[])[]
) =>
  Math.max(
    ...left.flatMap((pixel, row) =>
      pixel.map((value, channel) =>
        Math.abs(value - (right[row]?.[channel] ?? 0))
      )
    )
  );

const magentaPixels = (shot: Rgba) => {
  let count = 0;

  for (let at = 0; at < shot.data.length; at += 4) {
    if (
      (shot.data[at] ?? 0) > 200 &&
      (shot.data[at + 1] ?? 0) < 60 &&
      (shot.data[at + 2] ?? 0) > 200
    ) {
      count += 1;
    }
  }

  return count;
};

const pixelAt = (shot: Rgba, x: number, y: number) => {
  const at = (y * shot.width + x) * 4;

  return [shot.data[at] ?? 0, shot.data[at + 1] ?? 0, shot.data[at + 2] ?? 0];
};

const isScreenGreen = (pixel: readonly number[]) =>
  pixel.every(
    (value, channel) => Math.abs(value - (SCREEN_GREEN[channel] ?? 0)) <= 2
  );

const whiteShare = (shot: Rgba | undefined) => {
  if (shot === undefined) {
    return 0;
  }

  let white = 0;

  for (let at = 0; at < shot.data.length; at += 4) {
    white +=
      (shot.data[at] ?? 0) >= 250 &&
      (shot.data[at + 1] ?? 0) >= 250 &&
      (shot.data[at + 2] ?? 0) >= 240
        ? 1
        : 0;
  }

  return white;
};

const GREEN_SCREEN = "fixture-greenscreen";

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
          `${golden.label} matches its ${golden.origin === "poc" ? "POC" : "engine"} goldens at frames ${caseFrames(golden).join(", ")}`,
          () =>
            Effect.gen(function* matchesGoldens() {
              const harness = yield* Harness;
              const fs = yield* FileSystem.FileSystem;
              const path = yield* Path.Path;
              const frames = caseFrames(golden);

              const shots = yield* harness.render({
                cutFrame: golden.cutFrame,
                frames,
                steps: golden.steps,
              });

              for (const [index, frame] of frames.entries()) {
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

      test.effect(
        "a transparent overlay shows the picture through its holes and covers it where it is opaque",
        () =>
          Effect.gen(function* transparentOverlay() {
            const harness = yield* Harness;

            const [plain] = yield* harness.render({ frames: [45], steps: [] });

            const [perforated] = yield* harness.render({
              frames: [45],
              steps: [
                {
                  effectId: "overlay",
                  overlay: "fixture-perforation-alpha",
                  params: { mode: 6, opacity: 1 },
                },
              ],
            });

            expect(plain).toBeDefined();
            expect(perforated).toBeDefined();

            if (plain !== undefined && perforated !== undefined) {
              const middle = Math.round(plain.width / 2);
              const solid = 2;
              const edge = Math.round(plain.width * 0.16);

              expect(
                worstChannelGap(
                  column(perforated, middle),
                  column(plain, middle)
                )
              ).toBeLessThanOrEqual(1);

              expect(
                column(perforated, solid).every((pixel) =>
                  pixel.every(
                    (value, channel) =>
                      Math.abs(value - (FILM[channel] ?? 0)) <= 1
                  )
                )
              ).toBe(true);

              for (const [row, pixel] of column(perforated, edge).entries()) {
                const under = column(plain, edge)[row] ?? [];

                for (const [channel, value] of pixel.entries()) {
                  const half =
                    ((under[channel] ?? 0) + (FILM[channel] ?? 0)) / 2;

                  expect(Math.abs(value - half)).toBeLessThanOrEqual(3);
                }
              }

              expect(magentaPixels(perforated)).toBeLessThanOrEqual(
                magentaPixels(plain)
              );
            }
          })
      );

      test.effect(
        "KEY GREEN shows the picture wherever the overlay is screen green and keeps the card; without it the green covers the picture",
        () =>
          Effect.gen(function* keysGreen() {
            const harness = yield* Harness;
            const frame = 45;

            const [plain] = yield* harness.render({
              frames: [frame],
              steps: [],
            });

            const layer = (key: number) =>
              harness.render({
                frames: [frame],
                steps: [
                  {
                    effectId: "overlay",
                    overlay: GREEN_SCREEN,
                    params: { key, mode: 6, opacity: 1 },
                  },
                ],
              });

            const [keyed] = yield* layer(1);
            const [unkeyed] = yield* layer(0);

            expect(plain).toBeDefined();
            expect(keyed).toBeDefined();
            expect(unkeyed).toBeDefined();

            if (
              plain !== undefined &&
              keyed !== undefined &&
              unkeyed !== undefined
            ) {
              const card = greenScreenCard(plain.width, plain.height, frame);
              const margin = 3;
              let checked = 0;
              let notPicture = 0;
              let notGreen = 0;
              let notCard = 0;

              for (let y = 0; y < plain.height; y += 1) {
                for (let x = 0; x < plain.width; x += 1) {
                  const outside =
                    x < card.left - margin ||
                    x >= card.right + margin ||
                    y < card.top - margin ||
                    y >= card.bottom + margin;

                  const inside =
                    x > card.left + margin &&
                    x < card.right - margin - 1 &&
                    y > card.top + margin &&
                    y < card.bottom - margin - 1;

                  if (outside) {
                    checked += 1;
                    notPicture +=
                      worstChannelGap(
                        [pixelAt(keyed, x, y)],
                        [pixelAt(plain, x, y)]
                      ) > 1
                        ? 1
                        : 0;
                    notGreen += isScreenGreen(pixelAt(unkeyed, x, y)) ? 0 : 1;
                  }

                  if (inside) {
                    notCard +=
                      worstChannelGap(
                        [pixelAt(keyed, x, y)],
                        [[...GREEN_SCREEN_CARD]]
                      ) > 2
                        ? 1
                        : 0;
                  }
                }
              }

              expect(notPicture, "keyed green shows the picture").toBe(0);
              expect(notGreen, "unkeyed green covers the picture").toBe(0);
              expect(notCard, "the card stays opaque").toBe(0);
              expect(checked).toBeGreaterThan(plain.width * plain.height * 0.5);
            }
          })
      );

      test.effect(
        "LIGHTEN never darkens the picture and keeps the lighter of the two",
        () =>
          Effect.gen(function* lighten() {
            const harness = yield* Harness;

            const [plain] = yield* harness.render({ frames: [45], steps: [] });

            const [lightened] = yield* harness.render({
              frames: [45],
              steps: [
                {
                  effectId: "overlay",
                  overlay: "fixture-burn",
                  params: { mode: 7, opacity: 1 },
                },
              ],
            });

            expect(plain).toBeDefined();
            expect(lightened).toBeDefined();

            if (plain !== undefined && lightened !== undefined) {
              let darker = 0;
              let lifted = 0;

              for (let at = 0; at < plain.data.length; at += 1) {
                if (at % 4 !== 3) {
                  const before = plain.data[at] ?? 0;
                  const after = lightened.data[at] ?? 0;

                  darker += after < before - 1 ? 1 : 0;
                  lifted += after > before + 8 ? 1 : 0;
                }
              }

              expect(darker).toBe(0);
              expect(lifted).toBeGreaterThan(0);
            }
          })
      );

      for (const transition of TRANSITION_CASES) {
        test.effect(
          `${transition.label} matches its goldens at p = ${TRANSITION_PROGRESS.join(", ")}`,
          () =>
            Effect.gen(function* matchesTransitionGoldens() {
              const harness = yield* Harness;
              const fs = yield* FileSystem.FileSystem;
              const path = yield* Path.Path;

              const shots = yield* harness.renderTransition({
                progress: TRANSITION_PROGRESS,
                secondSteps: transition.secondSteps,
                steps: transition.steps,
                transition: transition.transition,
              });

              for (const [index, progress] of TRANSITION_PROGRESS.entries()) {
                const file = transitionFile(transition.id, progress);

                const expected = decodePng(
                  yield* fs.readFile(
                    path.join(import.meta.dirname, "goldens", file)
                  )
                );

                const shot = shots[index];

                expect(shot, `${file} was rendered`).toBeDefined();

                if (shot !== undefined) {
                  const diff = comparePixels(shot, expected);

                  expect(
                    diff.overOneLevel,
                    `${file}: share of pixels more than ${MAX_LEVEL_STEP} level off (worst ${diff.maxLevel})`
                  ).toBeLessThanOrEqual(MAX_PIXELS_OVER_ONE_LEVEL);
                }
              }
            })
        );
      }

      for (const title of TITLE_CASES) {
        test.effect(
          `${title.label} matches its goldens coming in and holding`,
          () =>
            Effect.gen(function* matchesTitleGoldens() {
              const harness = yield* Harness;
              const fs = yield* FileSystem.FileSystem;
              const path = yield* Path.Path;

              const shots = yield* harness.renderTitle({
                font: title.font,
                layer: title.layer,
                steps: title.steps,
                style: title.style,
                times: TITLE_PROGRESS.map(titleTimeUs),
              });

              for (const [index, progress] of TITLE_PROGRESS.entries()) {
                const file = titleFile(title.id, progress);

                const expected = decodePng(
                  yield* fs.readFile(
                    path.join(import.meta.dirname, "goldens", file)
                  )
                );

                const shot = shots[index];

                expect(shot, `${file} was rendered`).toBeDefined();

                if (shot !== undefined) {
                  const diff = comparePixels(shot, expected);

                  expect(
                    diff.overOneLevel,
                    `${file}: share of pixels more than ${MAX_LEVEL_STEP} level off (worst ${diff.maxLevel})`
                  ).toBeLessThanOrEqual(MAX_PIXELS_OVER_ONE_LEVEL);
                }
              }
            })
        );
      }

      test.effect(
        "a title leaves every frame outside its time untouched, and changes the frames inside it",
        () =>
          Effect.gen(function* titleOnlyInItsTime() {
            const harness = yield* Harness;

            const times = [
              0,
              TITLE_FIXTURE.startUs - 1,
              TITLE_FIXTURE.startUs + TITLE_FIXTURE.inUs + 200_000,
              TITLE_FIXTURE.endUs,
              2_900_000,
            ];

            const steps = [{ effectId: "vhs-tape" }];

            const plain = yield* harness.renderTitle({
              font: "CAMCORDER",
              layer: "UNDER",
              steps,
              style: "LINE",
              text: " ",
              times,
            });

            const titled = yield* harness.renderTitle({
              font: "CAMCORDER",
              layer: "UNDER",
              steps,
              style: "LINE",
              times,
            });

            const changed = titled.map((shot, index) => {
              const other = plain[index];

              return other === undefined
                ? -1
                : comparePixels(shot, other).maxLevel;
            });

            expect(changed).toEqual([0, 0, changed[2], 0, 0]);
            expect(changed[2]).toBeGreaterThan(100);
          })
      );

      test.effect(
        "OVER keeps the text white on top of the look; UNDER puts it through the look",
        () =>
          Effect.gen(function* overStaysClean() {
            const harness = yield* Harness;
            const steps = [{ effectId: "camcorder" }, { effectId: "crt" }];

            const times = [
              TITLE_FIXTURE.startUs + TITLE_FIXTURE.inUs + 200_000,
            ];

            const look = (layer: string) =>
              harness.renderTitle({
                font: "SANS",
                layer,
                steps,
                style: "WORD",
                times,
              });

            const [plain] = yield* harness.renderTitle({
              font: "SANS",
              layer: "OVER",
              steps,
              style: "WORD",
              text: " ",
              times,
            });

            const [over] = yield* look("OVER");
            const [under] = yield* look("UNDER");

            expect(whiteShare(over) - whiteShare(plain)).toBeGreaterThan(200);
            expect(whiteShare(under) - whiteShare(plain)).toBeLessThan(
              (whiteShare(over) - whiteShare(plain)) / 2
            );
          })
      );
    }
  );
});
