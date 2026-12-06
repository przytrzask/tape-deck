import { ProjectSnapshot, planProject } from "@tape-deck/domain";
import { createEngine } from "@tape-deck/engine";
import { Effect, Schema } from "effect";

import { ExportFrames } from "./export-frames.js";
import { FramesFailed } from "./frames-failed.js";

const JPEG_QUALITY = 0.9;

const MAX_ROUNDS = 4;

const StillRequest = Schema.fromJsonString(
  Schema.Struct({
    height: Schema.Int,
    snapshot: Schema.toCodecJson(ProjectSnapshot),
    tUs: Schema.Finite,
    width: Schema.Int,
  })
);

const encodeFailed = (cause: unknown) =>
  new FramesFailed({
    message: `Could not encode the still: ${String(cause)}`,
    url: "canvas",
  });

const toBase64 = (blob: Blob) =>
  Effect.tryPromise({
    catch: encodeFailed,
    try: () => blob.arrayBuffer(),
  }).pipe(
    Effect.map((buffer) => {
      let binary = "";

      for (const byte of new Uint8Array(buffer)) {
        binary += String.fromCodePoint(byte);
      }

      return btoa(binary);
    })
  );

const renderOnce = (
  canvas: OffscreenCanvas,
  frames: ExportFrames,
  plan: ReturnType<typeof planProject>,
  tUs: number
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => createEngine(canvas)),
    (engine) =>
      Effect.sync(() => {
        engine.resize(canvas.width, canvas.height);
        engine.setPlan(plan);
        engine.renderAt(tUs, frames);

        return frames.missed;
      }),
    (engine) =>
      Effect.sync(() => {
        engine.dispose();
      })
  );

const still = (json: string) =>
  Effect.gen(function* renderStill() {
    const request = yield* Schema.decodeEffect(StillRequest)(json);
    const { snapshot } = request;
    const plan = planProject(snapshot.project, snapshot.media);
    const canvas = new OffscreenCanvas(request.width, request.height);

    const frames = yield* Effect.acquireRelease(
      Effect.sync(
        () =>
          new ExportFrames(plan, {
            overlays: snapshot.overlays.flatMap((overlay) =>
              overlay.previewUrl === undefined
                ? []
                : [{ key: overlay.assetId, url: overlay.previewUrl }]
            ),
            sources: snapshot.media.flatMap((media) =>
              media.previewUrl === undefined
                ? []
                : [{ key: media.clipId, url: media.previewUrl }]
            ),
          })
      ),
      (made) =>
        Effect.sync(() => {
          made.release();
        })
    );

    yield* frames.prepare(request.tUs);

    let missed = yield* renderOnce(canvas, frames, plan, request.tUs);

    for (let round = 1; missed.length > 0 && round < MAX_ROUNDS; round += 1) {
      yield* frames.load(missed);
      missed = yield* renderOnce(canvas, frames, plan, request.tUs);
    }

    if (missed.length > 0) {
      return yield* new FramesFailed({
        message: `Frames still missing after ${MAX_ROUNDS} rounds: ${missed.map((frame) => `${frame.url} @ ${frame.us} µs`).join(", ")}`,
        url: missed[0]?.url ?? "",
      });
    }

    const blob = yield* Effect.tryPromise({
      catch: encodeFailed,
      try: () =>
        canvas.convertToBlob({ quality: JPEG_QUALITY, type: "image/jpeg" }),
    });

    return { jpeg: yield* toBase64(blob) };
  }).pipe(Effect.scoped);

const gpu = () => {
  const gl = new OffscreenCanvas(2, 2).getContext("webgl2");

  if (gl === null) {
    return "none";
  }

  const info = gl.getExtension("WEBGL_debug_renderer_info");

  return String(
    gl.getParameter(info === null ? gl.RENDERER : info.UNMASKED_RENDERER_WEBGL)
  );
};

Object.assign(globalThis, {
  tapeDeckRender: {
    gpu,
    still: (json: string) => Effect.runPromise(still(json)),
  },
});
