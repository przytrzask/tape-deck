import type { Path } from "effect";

export const MEDIA_PREFIX = "/media";

export const PREVIEW_FILE = "preview.mp4";

export const PREVIEW_PART = "preview.part.mp4";

export interface CachePaths {
  readonly clipDir: (trip: string, file: string) => string;
  readonly clipUrl: (trip: string, file: string, name: string) => string;
  readonly clockFile: (trip: string) => string;
  readonly mediaRoot: string;
  readonly tripIndex: (trip: string) => string;
}

export const cachePaths = (path: Path.Path, dataDir: string): CachePaths => {
  const mediaRoot = path.join(dataDir, "cache", "media");

  return {
    clipDir: (trip, file) => path.join(mediaRoot, "clips", trip, file),
    clipUrl: (trip, file, name) =>
      `${MEDIA_PREFIX}/clips/${encodeURIComponent(trip)}/${encodeURIComponent(file)}/${name}`,
    clockFile: (trip) => path.join(dataDir, "trips", `${trip}.json`),
    mediaRoot,
    tripIndex: (trip) => path.join(dataDir, "cache", "trips", `${trip}.json`),
  };
};
