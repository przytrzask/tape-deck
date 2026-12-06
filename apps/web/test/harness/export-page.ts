import { frameTimeUs, lookFromSteps, planFilm } from "@tape-deck/domain";
import type { LookStep, Segment } from "@tape-deck/domain";
import {
  createEngine,
  createTestFrames,
  isTransparentFixture,
} from "@tape-deck/engine";
import { FIXTURE, readCanvas } from "@tape-deck/engine/testing/page";
import { Effect, Option } from "effect";
import {
  BufferSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  Quality,
  WebMOutputFormat,
} from "mediabunny";

import { ExportFrames } from "../../src/features/render/export-frames.ts";
import { FramesFailed } from "../../src/features/render/frames-failed.ts";

export interface ExportSpec {
  readonly frames: readonly number[];
  readonly steps: readonly LookStep[];
}

const FIXTURE_URL = "fixture://clip.mp4";

const FIXTURE_SOURCE = "fixture/clip.mp4";

const OVERLAY_FRAMES = 60;

const FIXTURE_BITRATE = 40_000_000;

const testFrames = createTestFrames({
  fps: FIXTURE.fps,
  height: FIXTURE.sourceHeight,
  width: FIXTURE.sourceWidth,
});

const fixturePlan = (steps: readonly LookStep[]) =>
  planFilm(
    {
      aspect: "16:9",
      clips: [
        {
          id: "fixture",
          inUs: 0,
          look: Option.none(),
          outUs: frameTimeUs(FIXTURE.fps, FIXTURE.lengthFrames),
          source: FIXTURE_SOURCE,
        },
      ],
      fps: FIXTURE.fps,
      framing: "fill",
      look: lookFromSteps(steps),
    },
    () => ({ wallStartUs: Option.some(FIXTURE.wallStartUs) })
  );

const [segment] = fixturePlan([]).segments;

const failed = (cause: unknown) =>
  new FramesFailed({ message: String(cause), url: "fixture" });

const promise = <A>(attempt: () => Promise<A>) =>
  Effect.tryPromise({ catch: failed, try: attempt });

const encodeClip = (
  length: number,
  paint: (frame: number) => TexImageSource | undefined,
  transparent = false
) =>
  Effect.gen(function* encodeFixtureClip() {
    const canvas = new OffscreenCanvas(
      FIXTURE.sourceWidth,
      FIXTURE.sourceHeight
    );

    const context = canvas.getContext("2d");
    const target = new BufferTarget();

    const output = new Output({
      format: transparent ? new WebMOutputFormat() : new Mp4OutputFormat(),
      target,
    });

    const source = new CanvasSource(canvas, {
      alpha: transparent ? "keep" : "discard",
      codec: transparent ? "vp9" : "avc",
      keyFrameInterval: 2,
      quality: new Quality(FIXTURE_BITRATE),
    });

    output.addVideoTrack(source, { frameRate: FIXTURE.fps });
    yield* promise(() => output.start());

    yield* Effect.forEach(
      Array.from({ length }, (_, frame) => frame),
      (frame) => {
        const image = paint(frame);

        if (image instanceof ImageData) {
          context?.putImageData(image, 0, 0);
        }

        return promise(() => source.add(frame / FIXTURE.fps, 1 / FIXTURE.fps));
      },
      { concurrency: 1, discard: true }
    );

    yield* promise(() => output.finalize());

    return target.buffer ?? new ArrayBuffer(0);
  });

const clips = new Map<string, ArrayBuffer>();

const clipFor = (
  url: string,
  make: Effect.Effect<ArrayBuffer, FramesFailed>
) => {
  const cached = clips.get(url);

  return cached === undefined
    ? Effect.tap(make, (made) => Effect.sync(() => clips.set(url, made)))
    : Effect.succeed(cached);
};

const fixtureClip = clipFor(
  FIXTURE_URL,
  encodeClip(FIXTURE.lengthFrames, (frame) =>
    segment === undefined
      ? undefined
      : testFrames.source(segment, frameTimeUs(FIXTURE.fps, frame))
  )
);

const overlayUrl = (asset: string) => `fixture-overlay://${asset}`;

const overlayClip = (asset: string) =>
  clipFor(
    overlayUrl(asset),
    encodeClip(
      OVERLAY_FRAMES,
      (frame) => testFrames.overlay(asset, frameTimeUs(FIXTURE.fps, frame)),
      isTransparentFixture(asset)
    )
  );

const exportFrames = (steps: readonly LookStep[]) =>
  Effect.gen(function* makeExportFrames() {
    const assets = [
      ...new Set(
        steps.flatMap((step) =>
          step.overlay === undefined ? [] : [step.overlay]
        )
      ),
    ];

    const buffers = new Map([[FIXTURE_URL, yield* fixtureClip]]);

    for (const asset of assets) {
      buffers.set(overlayUrl(asset), yield* overlayClip(asset));
    }

    return new ExportFrames(fixturePlan(steps), {
      open: (url) => new BufferSource(buffers.get(url) ?? new ArrayBuffer(0)),
      overlays: assets.map((asset) => ({ key: asset, url: overlayUrl(asset) })),
      sources: [{ key: FIXTURE_SOURCE, url: FIXTURE_URL }],
    });
  });

const render = (spec: ExportSpec) =>
  Effect.gen(function* renderThroughExportFrames() {
    const frames = yield* exportFrames(spec.steps);
    const canvas = new OffscreenCanvas(FIXTURE.width, FIXTURE.height);
    const engine = createEngine(canvas);
    const shots: string[] = [];
    let missed = 0;

    engine.resize(FIXTURE.width, FIXTURE.height);
    engine.setPlan(fixturePlan(spec.steps));

    for (const frame of spec.frames) {
      const tUs = frameTimeUs(FIXTURE.fps, frame);

      yield* frames.prepare(tUs);
      engine.renderAt(tUs, frames);
      missed += frames.missed.length;
      shots.push(readCanvas(canvas));
    }

    engine.dispose();
    frames.release();

    return { missed, shots };
  });

const meanDifference = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
  let sum = 0;

  for (let at = 0; at < a.length; at += 4) {
    for (let channel = 0; channel < 3; channel += 1) {
      sum += Math.abs((a[at + channel] ?? 0) - (b[at + channel] ?? 0));
    }
  }

  return sum / ((a.length / 4) * 3);
};

const pixelsOf = (image: TexImageSource | undefined) => {
  const canvas = new OffscreenCanvas(FIXTURE.sourceWidth, FIXTURE.sourceHeight);
  const context = canvas.getContext("2d");

  if (image instanceof ImageData) {
    context?.putImageData(image, 0, 0);
  } else if (image instanceof VideoFrame) {
    context?.drawImage(image, 0, 0);
  }

  return (
    context?.getImageData(0, 0, FIXTURE.sourceWidth, FIXTURE.sourceHeight)
      .data ?? new Uint8ClampedArray()
  );
};

const nearestFrame = (decoded: Uint8ClampedArray, at: Segment) => {
  let best = -1;
  let bestDifference = Number.POSITIVE_INFINITY;

  for (let frame = 0; frame < FIXTURE.lengthFrames; frame += 1) {
    const difference = meanDifference(
      decoded,
      pixelsOf(testFrames.source(at, frameTimeUs(FIXTURE.fps, frame)))
    );

    if (difference < bestDifference) {
      best = frame;
      bestDifference = difference;
    }
  }

  return best;
};

const nearestFrames = (moments: readonly number[]) =>
  Effect.gen(function* findNearestFrames() {
    const frames = yield* exportFrames([]);
    const nearest: number[] = [];

    for (const sourceUs of moments) {
      yield* frames.prepare(sourceUs);

      nearest.push(
        segment === undefined
          ? -1
          : nearestFrame(pixelsOf(frames.source(segment, sourceUs)), segment)
      );
    }

    frames.release();

    return nearest;
  });

Object.assign(globalThis, {
  tapeDeckExport: {
    nearestFrames: (moments: readonly number[]) =>
      Effect.runPromise(nearestFrames(moments)),
    render: (spec: ExportSpec) => Effect.runPromise(render(spec)),
  },
});
