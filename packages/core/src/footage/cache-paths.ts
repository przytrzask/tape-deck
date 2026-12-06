import type { Path } from "effect";

export const MEDIA_PREFIX = "/media";

export const PREVIEW_FILE = "preview.mp4";

export const PREVIEW_PART = "preview.part.mp4";

export interface CachePaths {
  readonly clipDir: (trip: string, file: string) => string;
  readonly clipUrl: (trip: string, file: string, name: string) => string;
  readonly clockFile: (trip: string) => string;
  readonly mediaRoot: string;
  readonly overlayDir: (assetId: string) => string;
  readonly overlayUrl: (assetId: string, name: string) => string;
  readonly projectDir: (projectId: string) => string;
  readonly projectsRoot: string;
  readonly stillDir: (projectId: string) => string;
  readonly stillUrl: (projectId: string, name: string) => string;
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
    overlayDir: (assetId) =>
      path.join(mediaRoot, "overlays", ...assetId.split("/")),
    overlayUrl: (assetId, name) =>
      `${MEDIA_PREFIX}/overlays/${assetId.split("/").map(encodeURIComponent).join("/")}/${name}`,
    projectDir: (projectId) => path.join(dataDir, "projects", projectId),
    projectsRoot: path.join(dataDir, "projects"),
    stillDir: (projectId) => path.join(mediaRoot, "stills", projectId),
    stillUrl: (projectId, name) =>
      `${MEDIA_PREFIX}/stills/${encodeURIComponent(projectId)}/${encodeURIComponent(name)}`,
    tripIndex: (trip) => path.join(dataDir, "cache", "trips", `${trip}.json`),
  };
};
