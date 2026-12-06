import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { AssetId } from "@tape-deck/domain";
import { OverlayInfo, probeOverlay } from "@tape-deck/media";
import {
  makeAlphaClip,
  makeColorClip,
  makeGreenScreenClip,
} from "@tape-deck/media/testing";
import { Effect, FileSystem, Layer, Option, Path, Schema } from "effect";
import { TestClock } from "effect/testing";

import { Assets } from "../src/assets/assets.js";
import {
  SAMPLE_BYTES,
  contentKey,
  duplicateIds,
  isOverlayVideo,
  keepOrder,
  samplePoints,
  sizeTwins,
} from "../src/assets/overlay-index.js";
import { TapeDeckConfig } from "../src/config.js";
import { listOverlays } from "../src/handlers/assets.js";
import { JobQueue } from "../src/jobs/job-queue.js";
import { CoreServices } from "../src/services.js";

const GRAIN = "EZCO-8mmGrain/16x9/8mmGrain_16x9_HardLight.mp4";

const GRAIN_COPY =
  "EZCO-EssentialLuts/EZCO-8mmGrain/16x9/8mmGrain_16x9_HardLight.mp4";

const PERFORATION = "Film Perforations/16mm_Perf50D_Alpha_Normal.mov";

const SPROCKETS = "Film Perforations/Sprockets.mov";

const STROKE = "EZCO-MixedMedia/Templates/S7/Assets/stroke_anim.mp4";

const GRASS = "EZCO-Gritty-HD/Textures/Grass.mp4";

const host = Layer.unwrap(
  Effect.gen(function* makeHost() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dataDir = yield* fs.makeTempDirectoryScoped();
    const assetsDir = yield* fs.makeTempDirectoryScoped();
    const at = (id: string) => path.join(assetsDir, ...id.split("/"));

    const opaque: readonly (readonly [string, string])[] = [
      [GRAIN, "0x808080"],
      ["Dirty Frames/16x9_Multiply.mp4", "0xf0f0f0"],
      ["EZCO-8mmGrain/Texture/8mmTexture_Burn_Lighten.mp4", "0x402010"],
      ["EZCO-8mmGrain/Clean/8mmGrain_Cleaner_Overlay.mp4", "0x7f7f7f"],
      ["EZCO-Gritty-HD/Elements/EZCO-Overlay04-Matte.mp4", "0x101010"],
      ["EZCO-Gritty-HD/Elements/EZCO-Overlay20-Matte.mp4", "0xe8e0d0"],
      ["EZCO-Gritty-HD/Film Flashes/EZCO-Flash01.mp4", "0xfff0d0"],
      ["EZCO-MixedMedia/Templates/S1/Source Footage.mp4", "0x205020"],
      ["EZCO-MixedMedia/Tutorial/MXM_Tutorial (Install).mp4", "0x202050"],
      ["EZCO-8mmGrain02-4K/Premiere/Placeholder.mp4", "0x502020"],
      [GRASS, "0x3C8C28"],
    ];

    for (const [id, color] of opaque) {
      yield* fs.makeDirectory(path.dirname(at(id)), { recursive: true });
      yield* makeColorClip(at(id), {
        color,
        fps: 24,
        height: 90,
        seconds: 1,
        width: 160,
      });
    }

    yield* fs.makeDirectory(path.dirname(at(STROKE)), { recursive: true });
    yield* makeGreenScreenClip(at(STROKE), {
      cardColor: "black",
      cardShare: 0.2,
      fps: 24,
      height: 90,
      seconds: 1,
      width: 160,
    });

    yield* fs.makeDirectory(path.dirname(at(GRAIN_COPY)), { recursive: true });
    yield* fs.copyFile(at(GRAIN), at(GRAIN_COPY));

    yield* fs.makeDirectory(at("Film Burns"), { recursive: true });
    yield* fs.copyFile(at(GRAIN), at("Film Burns/Burn01.mp4"));

    const { size } = yield* fs.stat(at("Film Burns/Burn01.mp4"));

    yield* Effect.scoped(
      Effect.gen(function* changeOneRun() {
        const burn = yield* fs.open(at("Film Burns/Burn01.mp4"), {
          flag: "r+",
        });

        yield* burn.seek(size / 2n, "start");
        yield* burn.writeAll(Uint8Array.from([0xde, 0xad, 0xbe, 0xef]));
      })
    );

    yield* fs.makeDirectory(at("Film Perforations"), { recursive: true });

    for (const [id, color] of [
      [PERFORATION, "magenta"],
      [SPROCKETS, "cyan"],
    ] as const) {
      yield* makeAlphaClip(at(id), {
        color,
        fps: 24,
        height: 180,
        opaqueShare: 0.25,
        seconds: 1,
        width: 320,
      });
    }

    yield* fs.writeFileString(at("Film Burns/._Burn01.mp4"), "");

    return CoreServices.pipe(
      Layer.provideMerge(
        TapeDeckConfig.configLayer({
          assetsDir: Option.some(assetsDir),
          dataDir,
          footageDir: Option.none(),
          host: "127.0.0.1",
          port: 5177,
        })
      )
    );
  })
).pipe(Layer.provideMerge(NodeServices.layer));

const byId = <A extends { readonly id: string }>(list: readonly A[]) =>
  new Map(list.map((entry) => [entry.id, entry]));

describe("the overlay index", () => {
  it.effect(
    "lists every overlay video once, with its blend hint, transparency and thumbnail, and makes a VP9 copy with alpha for a transparent one",
    () =>
      Effect.gen(function* listsOverlays() {
        const jobs = yield* JobQueue;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { dataDir } = yield* TapeDeckConfig;

        const first = byId(yield* listOverlays.handler({}));

        expect([...first.keys()].toSorted()).toEqual(
          [
            GRAIN,
            "Dirty Frames/16x9_Multiply.mp4",
            "EZCO-8mmGrain/Clean/8mmGrain_Cleaner_Overlay.mp4",
            "EZCO-8mmGrain/Texture/8mmTexture_Burn_Lighten.mp4",
            "EZCO-Gritty-HD/Elements/EZCO-Overlay04-Matte.mp4",
            "EZCO-Gritty-HD/Elements/EZCO-Overlay20-Matte.mp4",
            "EZCO-Gritty-HD/Film Flashes/EZCO-Flash01.mp4",
            "Film Burns/Burn01.mp4",
            GRASS,
            PERFORATION,
            SPROCKETS,
            STROKE,
          ].toSorted()
        );

        expect(
          Object.fromEntries(
            [...first.values()].map((overlay) => [overlay.id, overlay.blend])
          )
        ).toMatchObject({
          [GRAIN]: "HARD LIGHT",
          "Dirty Frames/16x9_Multiply.mp4": "MULTIPLY",
          "EZCO-8mmGrain/Clean/8mmGrain_Cleaner_Overlay.mp4": "OVERLAY",
          "EZCO-8mmGrain/Texture/8mmTexture_Burn_Lighten.mp4": "LIGHTEN",
          "EZCO-Gritty-HD/Elements/EZCO-Overlay04-Matte.mp4": "SCREEN",
          "EZCO-Gritty-HD/Film Flashes/EZCO-Flash01.mp4": "SCREEN",
          [PERFORATION]: "NORMAL",
        });

        expect(first.get(PERFORATION)?.transparent).toBe(true);
        expect(first.get(SPROCKETS)?.transparent).toBe(false);
        expect(first.get(GRAIN)?.transparent).toBe(false);

        const thumbnails = yield* jobs.active("thumbnails", "overlays");

        expect(Option.isSome(thumbnails)).toBe(true);

        if (Option.isSome(thumbnails)) {
          expect((yield* jobs.await(thumbnails.value.id)).state).toBe("done");
        }

        const later = byId(yield* listOverlays.handler({}));

        expect(
          [...later.values()].every(
            (overlay) => overlay.thumbnailUrl !== undefined
          )
        ).toBe(true);
        expect(
          later.get("EZCO-Gritty-HD/Elements/EZCO-Overlay20-Matte.mp4")?.blend
        ).toBe("MULTIPLY");
        expect(
          later.get("EZCO-Gritty-HD/Elements/EZCO-Overlay04-Matte.mp4")?.blend
        ).toBe("SCREEN");
        expect(
          later.get("EZCO-Gritty-HD/Film Flashes/EZCO-Flash01.mp4")?.blend
        ).toBe("SCREEN");
        expect(later.get(STROKE)).toMatchObject({
          blend: "NORMAL",
          greenScreen: true,
          transparent: false,
        });
        expect(
          [...later.values()].flatMap((overlay) =>
            overlay.greenScreen ? [overlay.id] : []
          )
        ).toEqual([STROKE]);
        expect(later.get(SPROCKETS)).toMatchObject({
          blend: "NORMAL",
          thumbnailUrl:
            "/media/overlays/Film%20Perforations/Sprockets.mov/thumb.jpg",
          transparent: true,
        });

        const strokeInfo = path.join(
          dataDir,
          "cache",
          "media",
          "overlays",
          ...STROKE.split("/"),
          "info.json"
        );

        const { assetsDir } = yield* TapeDeckConfig;

        const beforeKeying = yield* probeOverlay(
          path.join(
            Option.getOrElse(assetsDir, () => ""),
            ...STROKE.split("/")
          )
        );

        yield* fs.writeFileString(
          strokeInfo,
          yield* Schema.encodeEffect(Schema.fromJsonString(OverlayInfo))({
            ...beforeKeying,
            brightness: 0.6,
          })
        );

        const stale = byId(yield* listOverlays.handler({}));

        expect(stale.get(STROKE)?.thumbnailUrl).toBeUndefined();

        const remeasure = yield* jobs.active("thumbnails", "overlays");

        if (Option.isSome(remeasure)) {
          expect((yield* jobs.await(remeasure.value.id)).state).toBe("done");
        }

        expect(Option.isSome(remeasure)).toBe(true);

        const rescanned = byId(yield* listOverlays.handler({}));

        expect(rescanned.get(STROKE)).toMatchObject({
          blend: "NORMAL",
          greenScreen: true,
        });
        expect(rescanned.get(STROKE)?.thumbnailUrl).toBeDefined();

        const assets = yield* Assets;

        const preparing = yield* assets.prepareOverlay(
          AssetId.make(PERFORATION)
        );

        if (preparing.job !== undefined) {
          expect((yield* jobs.await(preparing.job.id)).state).toBe("done");
        }

        const [ready] = yield* assets.overlayPreviews([
          AssetId.make(PERFORATION),
        ]);

        expect(ready).toMatchObject({
          preview: "ready",
          previewUrl:
            "/media/overlays/Film%20Perforations/16mm_Perf50D_Alpha_Normal.mov/overlay.webm",
        });

        const copy = path.join(
          dataDir,
          "cache",
          "media",
          "overlays",
          "Film Perforations",
          "16mm_Perf50D_Alpha_Normal.mov",
          "overlay.webm"
        );

        expect(yield* fs.exists(copy)).toBe(true);

        const info = yield* probeOverlay(copy);

        expect(info).toMatchObject({ alpha: true, codec: "vp9" });
      }).pipe(Effect.scoped, Effect.provide(host))
  );
});

describe("the asset scan", () => {
  it.effect(
    "answers from the last scan at once when it is old, and picks up new videos from a rescan behind it",
    () =>
      Effect.gen(function* rescansBehind() {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { assetsDir } = yield* TapeDeckConfig;
        const root = Option.getOrElse(assetsDir, () => "");
        const added = "Film Burns/Burn02.mp4";

        const ids = listOverlays
          .handler({})
          .pipe(Effect.map((list) => list.map((overlay) => overlay.id)));

        expect(yield* ids).not.toContain(added);

        yield* makeColorClip(path.join(root, ...added.split("/")), {
          color: "0x402000",
          fps: 24,
          height: 90,
          seconds: 1,
          width: 160,
        });
        yield* TestClock.adjust("6 minutes");

        expect(yield* ids).not.toContain(added);

        const later = yield* ids.pipe(
          Effect.tap(() => TestClock.withLive(Effect.sleep("10 millis"))),
          Effect.repeat({
            times: 1000,
            until: (list) => list.includes(AssetId.make(added)),
          })
        );

        expect(later).toContain(added);
        expect(yield* fs.exists(path.join(root, "Film Burns"))).toBe(true);
      }).pipe(Effect.scoped, Effect.provide(host))
  );
});

describe("isOverlayVideo", () => {
  it.effect.prop(
    "never offers a hidden file or anything that is not a video",
    { path: Schema.String },
    ({ path }) =>
      Effect.sync(() => {
        if (isOverlayVideo(path)) {
          expect(/\.(?:mp4|mov|m4v|webm)$/iu.test(path)).toBe(true);
          expect(path.split("/").some((part) => part.startsWith("."))).toBe(
            false
          );
        }
      })
  );

  it("offers transparent overlays and leaves out template placeholders", () => {
    expect(isOverlayVideo("Film Perforations/Perf_Alpha_Normal.mov")).toBe(
      true
    );
    expect(isOverlayVideo("MixedMedia/S1/Assets/Source Footage.mp4")).toBe(
      false
    );
    expect(isOverlayVideo("MixedMedia/Tutorial/MXM_Tutorial.mp4")).toBe(false);
    expect(isOverlayVideo("8mmGrain02-4K/Premiere/Placeholder.mp4")).toBe(
      false
    );
  });
});

describe("duplicate overlays", () => {
  const Video = Schema.Struct({
    content: Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: 0 })),
    id: Schema.String.check(Schema.isPattern(/^[a-c](?:\/[a-c]){0,3}\.mp4$/u)),
  });

  it.effect.prop(
    "keep exactly one id per content, the shallowest and then the first by name",
    { videos: Schema.Array(Video) },
    ({ videos }) =>
      Effect.sync(() => {
        const unique = [
          ...new Map(videos.map((video) => [video.id, video])).values(),
        ];

        const keyed = unique.map((video) => ({
          id: video.id,
          key: String(video.content),
        }));

        const hidden = duplicateIds(keyed);
        const kept = keyed.filter((video) => !hidden.has(video.id));

        expect(new Set(kept.map((video) => video.key)).size).toBe(kept.length);
        expect(new Set(kept.map((video) => video.key))).toEqual(
          new Set(keyed.map((video) => video.key))
        );

        for (const video of kept) {
          const twins = keyed.filter((other) => other.key === video.key);

          expect(
            twins.every((other) => keepOrder(video.id, other.id) <= 0)
          ).toBe(true);
        }
      })
  );

  it.effect.prop(
    "only files of the same size are compared",
    {
      sizes: Schema.Array(
        Schema.Int.check(Schema.isBetween({ maximum: 5, minimum: 1 }))
      ),
    },
    ({ sizes }) =>
      Effect.sync(() => {
        const videos = sizes.map((size, index) => ({ id: `v${index}`, size }));
        const twins = new Set(sizeTwins(videos));

        for (const video of videos) {
          const same = videos.filter((other) => other.size === video.size);

          expect(twins.has(video.id)).toBe(same.length > 1);
        }
      })
  );

  it.effect.prop(
    "sample a file at its start, middle and end, inside the file",
    {
      size: Schema.Int.check(
        Schema.isBetween({ maximum: 2 ** 40, minimum: 0 })
      ),
    },
    ({ size }) =>
      Effect.sync(() => {
        const points = samplePoints(size);

        const covered = Math.min(size, points.length * SAMPLE_BYTES);

        expect(points[0]).toBe(0);
        expect(points.every((point) => point === 0 || point < size)).toBe(true);
        expect(covered === size || size > SAMPLE_BYTES * 3).toBe(true);
        expect(contentKey(size, [])).toBe(String(size));
      })
  );
});
