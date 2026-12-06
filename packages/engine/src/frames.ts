import { frameIndexAt } from "@tape-deck/domain";
import type { Segment } from "@tape-deck/domain";

import { FrameRing } from "./history.js";

export interface FrameSource {
  readonly history: (
    segment: Segment,
    sourceUs: number
  ) => TexImageSource | undefined;
  readonly overlay: (
    asset: string,
    overlayUs: number
  ) => TexImageSource | undefined;
  readonly source: (
    segment: Segment,
    sourceUs: number
  ) => TexImageSource | undefined;
}

export interface TestFramesOptions {
  readonly fps: number;
  readonly height: number;
  readonly overlayFrames?: number;
  readonly width: number;
}

const BARS: readonly (readonly [number, number, number])[] = [
  [235, 235, 235],
  [235, 235, 16],
  [16, 235, 235],
  [16, 235, 16],
  [235, 16, 235],
  [235, 16, 16],
  [16, 16, 235],
];

const mix = (from: number, to: number, amount: number) =>
  Math.round(from + (to - from) * amount);

const MODULUS = 2_147_483_647;

const LEHMER = 48_271;

const grain = (x: number, y: number, seed: number) => {
  const mixed =
    (x * 7919 + y * 104_729 + (seed % MODULUS) * 1_299_709) % MODULUS;

  const once = (mixed * LEHMER + 1) % MODULUS;

  return ((once * LEHMER) % MODULUS) / MODULUS;
};

const assetSeed = (asset: string) => {
  let seed = 7;

  for (const char of asset) {
    seed = (seed * 31 + (char.codePointAt(0) ?? 0)) % MODULUS;
  }

  return seed;
};

const paintSource = (width: number, height: number, frame: number) => {
  const data = new Uint8ClampedArray(width * height * 4);
  const sunX = width * (0.25 + 0.5 * ((frame % 91) / 90));
  const sunY = height * 0.3;
  const sunR = height * 0.09;
  const faceX = width * (0.8 - 0.35 * ((frame % 91) / 90));
  const faceY = height * 0.62;
  const faceR = height * 0.12;
  const horizon = Math.round(height * 0.55);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      let red = 0;
      let green = 0;
      let blue = 0;

      if (y < horizon) {
        const sky = y / horizon;
        red = mix(40, 190, sky);
        green = mix(90, 215, sky);
        blue = mix(170, 240, sky);
      } else {
        const snow = 205 + Math.round(grain(x, y, 1) * 40);
        red = snow;
        green = snow;
        blue = Math.min(255, snow + 8);
      }

      const ridge = horizon - Math.abs(((x * 3) % (width / 2)) - width / 4) / 2;

      if (y > ridge && y < horizon) {
        red = 70;
        green = 78;
        blue = 96;
      }

      if (y < height * 0.22 && x < width * 0.35) {
        const bar = BARS[Math.floor((x / (width * 0.35)) * BARS.length)];
        red = bar?.[0] ?? red;
        green = bar?.[1] ?? green;
        blue = bar?.[2] ?? blue;
      }

      if (x % 40 === 20 && y > horizon) {
        red = 24;
        green = 24;
        blue = 24;
      }

      const sun = (x - sunX) ** 2 + (y - sunY) ** 2;

      if (sun < sunR ** 2) {
        red = 255;
        green = 255;
        blue = 250;
      }

      const face = (x - faceX) ** 2 + (y - faceY) ** 2;

      if (face < faceR ** 2) {
        red = 214;
        green = 150;
        blue = 118;
      }

      if (y > height * 0.88 && x > width * 0.6) {
        red = 12;
        green = 14;
        blue = 18;
      }

      data[at] = red;
      data[at + 1] = green;
      data[at + 2] = blue;
      data[at + 3] = 255;
    }
  }

  return new ImageData(data, width, height);
};

const paintOverlay = (
  width: number,
  height: number,
  frame: number,
  seed: number
) => {
  const data = new Uint8ClampedArray(width * height * 4);
  const hue = seed % 3;
  const burnX = width * (0.15 + (0.7 * ((frame * 7 + seed) % 60)) / 60);
  const burnY = height * (0.2 + (0.6 * (Math.floor(seed / 8) % 10)) / 10);
  const reach = Math.max(width, height) * 0.45;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const distance = Math.hypot(x - burnX, y - burnY) / reach;
      const glow = Math.max(0, 1 - distance) ** 2;
      const speck = grain(x, y, frame * 131 + seed) > 0.985 ? 1 : 0;
      const level = Math.min(1, glow + speck * 0.8);

      data[at] = Math.round(255 * level);
      data[at + 1] = Math.round((hue === 1 ? 230 : 140) * level);
      data[at + 2] = Math.round((hue === 2 ? 220 : 40) * level);
      data[at + 3] = 255;
    }
  }

  return new ImageData(data, width, height);
};

const TRANSPARENT_ASSET = /alpha/iu;

export const isTransparentFixture = (asset: string) =>
  TRANSPARENT_ASSET.test(asset);

const sprocketAlpha = (x: number, y: number, frame: number, size: number) => {
  const pitch = size * 1.6;
  const along = (((y + frame * size * 0.2) % pitch) + pitch) % pitch;

  return x > size * 0.25 && x < size * 0.75 && along < size ? 0 : 255;
};

const paintPerforation = (width: number, height: number, frame: number) => {
  const data = new Uint8ClampedArray(width * height * 4);
  const band = Math.round(width * 0.14);
  const edge = Math.max(2, Math.round(width * 0.04));
  const size = band * 0.6;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const inner = Math.min(x, width - 1 - x);
      let alpha = 0;

      if (inner < band) {
        alpha = sprocketAlpha(inner, y, frame, size);
      } else if (inner < band + edge) {
        alpha = 128;
      }

      const film = alpha > 0;
      data[at] = film ? 28 : 255;
      data[at + 1] = film ? 18 : 0;
      data[at + 2] = film ? 12 : 255;
      data[at + 3] = alpha;
    }
  }

  return new ImageData(data, width, height);
};

const GREEN_SCREEN_ASSET = /green/iu;

export const isGreenScreenFixture = (asset: string) =>
  GREEN_SCREEN_ASSET.test(asset);

export const SCREEN_GREEN: readonly [number, number, number] = [80, 230, 64];

export const GREEN_SCREEN_CARD: readonly [number, number, number] = [
  250, 246, 236,
];

export const greenScreenCard = (
  width: number,
  height: number,
  frame: number
) => {
  const left = Math.round(width * (0.1 + 0.55 * (((frame * 7) % 60) / 59)));

  return {
    bottom: Math.round(height * 0.7),
    left,
    right: left + Math.round(width * 0.3),
    top: Math.round(height * 0.3),
  };
};

const paintGreenScreen = (width: number, height: number, frame: number) => {
  const data = new Uint8ClampedArray(width * height * 4);
  const card = greenScreenCard(width, height, frame);
  const border = Math.max(1, Math.round(width * 0.008));

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;

      const inside =
        x >= card.left && x < card.right && y >= card.top && y < card.bottom;

      const edge =
        inside &&
        (x < card.left + border ||
          x >= card.right - border ||
          y < card.top + border ||
          y >= card.bottom - border);

      let colour = SCREEN_GREEN;

      if (inside) {
        colour = edge ? [16, 16, 16] : GREEN_SCREEN_CARD;
      }

      const [red, green, blue] = colour;
      data[at] = red;
      data[at + 1] = green;
      data[at + 2] = blue;
      data[at + 3] = 255;
    }
  }

  return new ImageData(data, width, height);
};

const paintFixtureOverlay = (
  asset: string,
  options: TestFramesOptions,
  frame: number
) => {
  if (isTransparentFixture(asset)) {
    return paintPerforation(options.width, options.height, frame);
  }

  if (isGreenScreenFixture(asset)) {
    return paintGreenScreen(options.width, options.height, frame);
  }

  return paintOverlay(options.width, options.height, frame, assetSeed(asset));
};

export const createTestFrames = (options: TestFramesOptions) => {
  const overlayFrames = options.overlayFrames ?? 60;
  const sources = new FrameRing<ImageData>(96);
  const overlays = new Map<string, FrameRing<ImageData>>();

  const sourceFrame = (frame: number) => {
    const cached = sources.get(frame);

    if (cached !== undefined) {
      return cached;
    }

    const painted = paintSource(options.width, options.height, frame);
    sources.put(frame, painted);

    return painted;
  };

  const sourceAt = (sourceUs: number) =>
    sourceFrame(Math.max(0, frameIndexAt(options.fps, sourceUs)));

  const frames: FrameSource = {
    history: (_segment, sourceUs) => sourceAt(sourceUs),
    overlay: (asset, overlayUs) => {
      const frame =
        Math.max(0, frameIndexAt(options.fps, overlayUs)) % overlayFrames;

      const ring =
        overlays.get(asset) ?? new FrameRing<ImageData>(overlayFrames);

      overlays.set(asset, ring);
      const cached = ring.get(frame);

      if (cached !== undefined) {
        return cached;
      }

      const painted = paintFixtureOverlay(asset, options, frame);

      ring.put(frame, painted);

      return painted;
    },
    source: (_segment, sourceUs) => sourceAt(sourceUs),
  };

  return frames;
};
