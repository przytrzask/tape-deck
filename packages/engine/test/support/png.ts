// @effect-diagnostics nodeBuiltinImport:off -- The golden PNGs are encoded and decoded with node:zlib; Effect has no deflate module.
import { crc32, deflateSync, inflateSync } from "node:zlib";

export interface Rgba {
  readonly data: Uint8Array;
  readonly height: number;
  readonly width: number;
}

const SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

const RGBA_COLOUR = 6;

const chunk = (type: string, body: Uint8Array) => {
  const out = new Uint8Array(12 + body.length);
  const view = new DataView(out.buffer);
  const tagged = new Uint8Array(4 + body.length);
  tagged.set(new TextEncoder().encode(type), 0);
  tagged.set(body, 4);
  view.setUint32(0, body.length);
  out.set(tagged, 4);
  view.setUint32(8 + body.length, crc32(tagged));

  return out;
};

export const encodePng = (image: Rgba) => {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, image.width);
  view.setUint32(4, image.height);
  header.set([8, RGBA_COLOUR, 0, 0, 0], 8);
  const row = image.width * 4;
  const raw = new Uint8Array((row + 1) * image.height);

  for (let y = 0; y < image.height; y += 1) {
    raw.set(image.data.subarray(y * row, (y + 1) * row), y * (row + 1) + 1);
  }

  const parts = [
    SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", new Uint8Array()),
  ];

  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;

  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }

  return out;
};

const paeth = (left: number, up: number, upLeft: number) => {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);

  if (toLeft <= toUp && toLeft <= toUpLeft) {
    return left;
  }

  return toUp <= toUpLeft ? up : upLeft;
};

const unfilter = (
  filter: number,
  line: Uint8Array,
  previous: Uint8Array,
  out: Uint8Array
) => {
  for (let x = 0; x < line.length; x += 1) {
    const left = x >= 4 ? (out[x - 4] ?? 0) : 0;
    const up = previous[x] ?? 0;
    const upLeft = x >= 4 ? (previous[x - 4] ?? 0) : 0;
    const value = line[x] ?? 0;

    const predictors = [
      0,
      left,
      up,
      Math.floor((left + up) / 2),
      paeth(left, up, upLeft),
    ];

    out[x] = (value + (predictors[filter] ?? 0)) % 256;
  }
};

export const decodePng = (bytes: Uint8Array): Rgba => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = SIGNATURE.length;
  let width = 0;
  let height = 0;
  const idat: Uint8Array[] = [];

  while (at < bytes.length) {
    const length = view.getUint32(at);
    const type = new TextDecoder().decode(bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + length);

    if (type === "IHDR") {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
    }

    if (type === "IDAT") {
      idat.push(body);
    }

    at += length + 12;
  }

  const joined = new Uint8Array(
    idat.reduce((sum, part) => sum + part.length, 0)
  );

  let offset = 0;

  for (const part of idat) {
    joined.set(part, offset);
    offset += part.length;
  }

  const raw = inflateSync(joined);
  const row = width * 4;
  const data = new Uint8Array(row * height);
  let previous = new Uint8Array(row);

  for (let y = 0; y < height; y += 1) {
    const start = y * (row + 1);
    const line = data.subarray(y * row, (y + 1) * row);
    unfilter(
      raw[start] ?? 0,
      raw.subarray(start + 1, start + 1 + row),
      previous,
      line
    );
    previous = line;
  }

  return { data, height, width };
};

export interface PixelDiff {
  readonly maxLevel: number;
  readonly overOneLevel: number;
}

export const comparePixels = (actual: Rgba, expected: Rgba): PixelDiff => {
  if (actual.width !== expected.width || actual.height !== expected.height) {
    return { maxLevel: 255, overOneLevel: 1 };
  }

  let maxLevel = 0;
  let over = 0;
  const pixels = actual.width * actual.height;

  for (let pixel = 0; pixel < pixels; pixel += 1) {
    let worst = 0;

    for (let channel = 0; channel < 4; channel += 1) {
      const at = pixel * 4 + channel;
      worst = Math.max(
        worst,
        Math.abs((actual.data[at] ?? 0) - (expected.data[at] ?? 0))
      );
    }

    maxLevel = Math.max(maxLevel, worst);

    if (worst > 1) {
      over += 1;
    }
  }

  return { maxLevel, overOneLevel: over / pixels };
};
