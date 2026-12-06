import { NodeServices } from "@effect/platform-node";
import { describe, expect, it, layer } from "@effect/vitest";
import { Effect, FileSystem, Path, Schema } from "effect";

import {
  brightnessFrom,
  measureBrightness,
  measureGreenShare,
  OVERLAY_EDGE,
  OVERLAY_FPS,
  hasAlpha,
  makeOverlayCopy,
  makeOverlayThumbnail,
  overlayCopyArgs,
  overlayCopyFile,
  overlayEncoders,
  overlayInfoFrom,
  probeOverlay,
} from "../src/overlay-copy.js";
import {
  makeAlphaClip,
  makeGreenScreenClip,
  regionAlpha,
} from "../src/testing.js";

const Info = Schema.Struct({
  alpha: Schema.Boolean,
  codec: Schema.Literals(["prores", "h264", "vp9", "hevc"]),
  durationUs: Schema.Int.check(
    Schema.isBetween({ maximum: 60_000_000, minimum: 1 })
  ),
  height: Schema.Int.check(Schema.isBetween({ maximum: 4320, minimum: 2 })),
  width: Schema.Int.check(Schema.isBetween({ maximum: 7680, minimum: 2 })),
});

const valueAfter = (args: readonly string[], flag: string) =>
  args[args.indexOf(flag) + 1];

describe("overlay copies", () => {
  it.effect.prop(
    "a transparent video becomes VP9 WebM with an alpha plane, an opaque one H.264 MP4; both picture only, at most 1920 px, 30 fps",
    {
      encoder: Schema.Literals(["h264_videotoolbox", "libx264"]),
      info: Info,
    },
    ({ encoder, info }) =>
      Effect.sync(() => {
        const [chosen] = overlayEncoders(info, [encoder]);
        const output = `/cache/${overlayCopyFile(info.alpha)}`;

        const args = overlayCopyArgs(
          { info, input: "/assets/in.mov", output },
          chosen ?? encoder
        );

        const filter = valueAfter(args, "-vf") ?? "";

        expect(args).toContain("-an");
        expect(filter).toContain(`min(${OVERLAY_EDGE},iw)`);
        expect(filter).toContain(`fps=${OVERLAY_FPS}`);
        expect(args.at(-1)).toBe(output);
        expect(args.indexOf("-i")).toBeLessThan(args.indexOf("-vf"));

        if (info.alpha) {
          expect(chosen).toBe("libvpx-vp9");
          expect(output.endsWith(".webm")).toBe(true);
          expect(valueAfter(args, "-pix_fmt")).toBe("yuva420p");
          expect(filter).toContain("format=yuva420p");
          expect(valueAfter(args, "-f")).toBe("webm");
          expect(args.indexOf("libvpx-vp9") < args.indexOf("-i")).toBe(
            info.codec === "vp9"
          );
        } else {
          expect(chosen).toBe(encoder);
          expect(output.endsWith(".mp4")).toBe(true);
          expect(filter).toContain("format=yuv420p");
          expect(valueAfter(args, "-movflags")).toBe("+faststart");
        }
      })
  );

  it("see alpha in the pixel format or in a WebM alpha_mode tag", () => {
    expect(hasAlpha("yuva444p12le")).toBe(true);
    expect(hasAlpha("yuv420p", "1")).toBe(true);
    expect(hasAlpha("yuv422p10le")).toBe(false);
    expect(hasAlpha("yuv420p")).toBe(false);
    expect(
      overlayInfoFrom({
        format: { duration: "20.02" },
        streams: [
          {
            codec_name: "prores",
            codec_type: "video",
            height: 1080,
            pix_fmt: "yuva444p12le",
            width: 1920,
          },
        ],
      })
    ).toEqual({
      alpha: true,
      codec: "prores",
      durationUs: 20_020_000,
      height: 1080,
      width: 1920,
    });
    expect(overlayInfoFrom({ streams: [{ codec_type: "audio" }] })).toBe(
      undefined
    );
    expect(brightnessFrom("frame:0\nlavfi.signalstats.YAVG=127.5\n")).toBe(0.5);
    expect(brightnessFrom("no stats")).toBeUndefined();
  });
});

layer(NodeServices.layer, { excludeTestServices: true })(
  "real ffmpeg",
  (real) => {
    real.effect(
      "a ProRes 4444 overlay keeps its transparency in its VP9 copy, and its thumbnail is made",
      () =>
        Effect.gen(function* keepsAlpha() {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped();
          const source = path.join(dir, "Perf_Alpha_Normal.mov");
          const copy = path.join(dir, overlayCopyFile(true));
          const thumbnail = path.join(dir, "thumb.jpg");

          yield* makeAlphaClip(source, {
            color: "white",
            fps: 24,
            height: 180,
            opaqueShare: 0.25,
            seconds: 1,
            width: 320,
          });

          const info = yield* probeOverlay(source);

          expect(info).toMatchObject({ alpha: true, codec: "prores" });

          yield* makeOverlayCopy(
            { info, input: source, output: copy },
            ["libx264"],
            () => Effect.void
          );
          yield* makeOverlayThumbnail({
            info,
            input: source,
            output: thumbnail,
          });

          const copied = yield* probeOverlay(copy);

          expect(copied).toMatchObject({ alpha: true, codec: "vp9" });
          expect(yield* fs.exists(thumbnail)).toBe(true);
          expect(yield* measureBrightness(thumbnail)).toBeGreaterThan(0.3);

          const region = { frame: 10, height: 100, width: 40, y: 40 };

          expect(
            yield* regionAlpha(copy, { ...region, x: 10 })
          ).toBeGreaterThan(250);
          expect(yield* regionAlpha(copy, { ...region, x: 200 })).toBeLessThan(
            5
          );
        })
    );

    real.effect(
      "the screen-green share of a thumbnail counts the green-screen area and not grass, leaves or a green-tinted matte",
      () =>
        Effect.gen(function* measuresGreen() {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped();

          const shareOf = (
            name: string,
            clip: { readonly background?: string; readonly cardShare: number }
          ) =>
            Effect.gen(function* shareOfClip() {
              const source = path.join(dir, `${name}.mp4`);
              const thumbnail = path.join(dir, `${name}.jpg`);

              yield* makeGreenScreenClip(source, {
                ...clip,
                cardColor: "white",
                fps: 24,
                height: 180,
                seconds: 1,
                width: 320,
              });
              yield* makeOverlayThumbnail({
                info: yield* probeOverlay(source),
                input: source,
                output: thumbnail,
              });

              return yield* measureGreenShare(thumbnail);
            });

          expect(yield* shareOf("screen", { cardShare: 0.25 })).toBeCloseTo(
            0.75,
            1
          );
          expect(yield* shareOf("card", { cardShare: 0.95 })).toBeLessThan(0.1);

          for (const [name, background] of [
            ["grass", "0x3C8C28"],
            ["sunlit-leaves", "0x78C83C"],
            ["matte", "0x1E6E1E"],
            ["lime", "0xA0DC50"],
          ] as const) {
            expect(
              yield* shareOf(name, { background, cardShare: 0 }),
              name
            ).toBeLessThan(0.01);
          }

          for (const [name, background] of [
            ["pure-green", "0x00FF00"],
            ["chroma-green", "0x00B140"],
          ] as const) {
            expect(
              yield* shareOf(name, { background, cardShare: 0 }),
              name
            ).toBeGreaterThan(0.9);
          }
        })
    );
  }
);
