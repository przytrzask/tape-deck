export const SAMPLE_BYTES = 64 * 1024;

const VIDEO = /\.(?:mp4|mov|m4v|webm)$/iu;

const NOT_OVERLAYS =
  /(?:^|\/)(?:[^/]*placeholder[^/]*|source footage\.[^/]+|tutorial\/.*)$/iu;

const visiblePath = (relative: string) =>
  relative
    .split("/")
    .every((segment) => segment !== "" && !segment.startsWith("."));

export const isOverlayVideo = (relative: string) =>
  VIDEO.test(relative) && visiblePath(relative) && !NOT_OVERLAYS.test(relative);

export const samplePoints = (size: number): readonly number[] =>
  size <= SAMPLE_BYTES * 3
    ? [0, SAMPLE_BYTES, SAMPLE_BYTES * 2].filter(
        (point) => point === 0 || point < size
      )
    : [
        0,
        Math.floor((size - SAMPLE_BYTES) / 2),
        Math.max(0, size - SAMPLE_BYTES),
      ];

const HASH_MODULUS = 2_147_483_647;

export const rollingHash = (bytes: Uint8Array, multiplier = 31) => {
  let hash = 7;

  for (const byte of bytes) {
    hash = (hash * multiplier + byte + 1) % HASH_MODULUS;
  }

  return hash.toString(16).padStart(8, "0");
};

export const contentKey = (size: number, samples: readonly Uint8Array[]) =>
  [
    String(size),
    ...samples.flatMap((sample) => [
      rollingHash(sample),
      rollingHash(sample, 257),
    ]),
  ].join(":");

export const keepOrder = (left: string, right: string) => {
  const depth = left.split("/").length - right.split("/").length;

  return depth === 0 ? left.localeCompare(right) : depth;
};

const groupBy = <T, K>(items: readonly T[], keyOf: (item: T) => K) => {
  const groups = new Map<K, T[]>();

  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }

  return groups;
};

export interface SizedVideo {
  readonly id: string;
  readonly size: number;
}

export const sizeTwins = (videos: readonly SizedVideo[]) => {
  const bySize = groupBy(videos, (video) => video.size);

  return [...bySize.values()]
    .filter((group) => group.length > 1)
    .flatMap((group) => group.map((video) => video.id));
};

export interface KeyedVideo {
  readonly id: string;
  readonly key: string;
}

export const duplicateIds = (
  videos: readonly KeyedVideo[]
): ReadonlySet<string> => {
  const byKey = groupBy(videos, (video) => video.key);

  return new Set(
    [...byKey.values()].flatMap((group) =>
      group
        .map((video) => video.id)
        .toSorted(keepOrder)
        .slice(1)
    )
  );
};
