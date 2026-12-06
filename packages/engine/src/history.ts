export const MAX_GHOST_FRAMES = 32;

const ONE_LEVEL = 1 / 255;

export const ghostDepth = (decay: number) => {
  if (!(decay > 0)) {
    return 1;
  }

  if (decay >= 1) {
    return MAX_GHOST_FRAMES;
  }

  return Math.min(
    MAX_GHOST_FRAMES,
    Math.max(1, Math.ceil(Math.log(ONE_LEVEL) / Math.log(decay)))
  );
};

export const ghostWindowStart = (frame: number, depth: number) =>
  depth * Math.floor(frame / depth) - depth;

export class FrameRing<T> {
  readonly #capacity: number;
  readonly #entries = new Map<number, T>();
  readonly #evict: ((value: T) => void) | undefined;

  constructor(capacity: number, evict?: (value: T) => void) {
    this.#capacity = Math.max(1, capacity);
    this.#evict = evict;
  }

  get(frame: number): T | undefined {
    return this.#entries.get(frame);
  }

  put(frame: number, value: T) {
    const old = this.#entries.get(frame);

    if (old !== undefined && old !== value) {
      this.#evict?.(old);
    }

    this.#entries.delete(frame);
    this.#entries.set(frame, value);

    for (const [key, entry] of this.#entries) {
      if (this.#entries.size <= this.#capacity) {
        break;
      }

      this.#entries.delete(key);
      this.#evict?.(entry);
    }
  }

  clear() {
    for (const entry of this.#entries.values()) {
      this.#evict?.(entry);
    }

    this.#entries.clear();
  }
}
