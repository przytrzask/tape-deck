import {
  AssetId,
  AssetNotFound,
  AssetsUnavailable,
  DataFolderFailed,
} from "@tape-deck/domain";
import type { JobValue, OverlaySummaryValue } from "@tape-deck/domain";
import { listEncoders, preparePreview, probe } from "@tape-deck/media";
import type { VideoEncoder } from "@tape-deck/media";
import {
  Clock,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Ref,
} from "effect";
import { ChildProcessSpawner } from "effect/process";

import { TapeDeckConfig } from "../config.js";
import {
  PREVIEW_FILE,
  PREVIEW_PART,
  cachePaths,
} from "../footage/cache-paths.js";
import { JobQueue } from "../jobs/job-queue.js";

const VIDEO = /\.(?:mp4|mov|m4v)$/iu;

const TRANSPARENT = /alpha/iu;

const RESCAN_MS = 5 * 60 * 1000;

type AssetIdValue = typeof AssetId.Type;

export interface OverlayPreviewValue {
  readonly assetId: AssetIdValue;
  readonly job?: JobValue;
  readonly preview: "none" | "preparing" | "ready";
  readonly previewUrl?: string;
}

export const isOverlayVideo = (relative: string) =>
  VIDEO.test(relative) &&
  !TRANSPARENT.test(relative) &&
  relative
    .split("/")
    .every((segment) => segment !== "" && !segment.startsWith("."));

const dataFailed =
  (path: string, doing: string) => (cause: { readonly message: string }) =>
    new DataFolderFailed({
      message: `Could not ${doing} ${path}: ${cause.message}. Fix: check that TAPEDECK_DATA_DIR exists, is writable and has free space.`,
      path,
    });

const notFound = (assetId: string, root: string) =>
  new AssetNotFound({
    assetId,
    message: `There is no overlay video ${assetId} in ${root}. Fix: call listOverlays and use an id from it.`,
  });

export class Assets extends Context.Service<
  Assets,
  {
    readonly check: (
      assetIds: readonly AssetIdValue[]
    ) => Effect.Effect<void, AssetNotFound>;
    readonly listOverlays: Effect.Effect<
      readonly OverlaySummaryValue[],
      AssetsUnavailable | DataFolderFailed
    >;
    readonly overlayPreviews: (
      assetIds: readonly AssetIdValue[]
    ) => Effect.Effect<readonly OverlayPreviewValue[]>;
    readonly prepareOverlay: (
      assetId: AssetIdValue
    ) => Effect.Effect<
      OverlayPreviewValue,
      AssetsUnavailable | AssetNotFound | DataFolderFailed
    >;
  }
>()("@tape-deck/core/Assets") {
  static readonly layer = Layer.effect(
    Assets,
    Effect.gen(function* makeAssets() {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const jobs = yield* JobQueue;
      const { assetsDir, dataDir } = yield* TapeDeckConfig;
      const paths = cachePaths(path, dataDir);

      const scanned = yield* Ref.make(
        Option.none<{ readonly at: number; readonly ids: readonly string[] }>()
      );

      const withSpawner = Effect.provideService(
        ChildProcessSpawner.ChildProcessSpawner,
        spawner
      );

      const encoders = yield* listEncoders.pipe(
        withSpawner,
        Effect.orElseSucceed((): readonly VideoEncoder[] => ["libx264"])
      );

      const assetsRoot = Effect.gen(function* assetsRootEffect() {
        if (Option.isNone(assetsDir)) {
          return yield* new AssetsUnavailable({
            folder: "",
            message:
              "TAPEDECK_ASSETS_DIR is not set, so Tape Deck has no overlay videos to offer. Looks still work without overlays. Fix: set TAPEDECK_ASSETS_DIR to the asset folder (today ~/nas/documents/EZCO) and restart tapedeck serve.",
          });
        }

        const folder = assetsDir.value;

        const unavailable = (why: string) =>
          new AssetsUnavailable({
            folder,
            message: `Asset folder not available: ${folder} ${why}. Looks still work, but overlay layers stay blank. Fix: mount the NAS (or the drive that holds the assets) and try again.`,
          });

        const names = yield* fs
          .readDirectory(folder)
          .pipe(
            Effect.mapError((cause) =>
              unavailable(
                `cannot be read (${cause.message}); it is missing or not mounted`
              )
            )
          );

        if (!names.some((name) => !name.startsWith("."))) {
          return yield* unavailable(
            "is empty, which usually means the share is not mounted"
          );
        }

        return folder;
      });

      const scan = Effect.gen(function* scanEffect() {
        const root = yield* assetsRoot;
        const now = yield* Clock.currentTimeMillis;
        const last = yield* Ref.get(scanned);

        if (Option.isSome(last) && now - last.value.at < RESCAN_MS) {
          return last.value.ids;
        }

        const entries = yield* fs.readDirectory(root, { recursive: true }).pipe(
          Effect.mapError(
            (cause) =>
              new AssetsUnavailable({
                folder: root,
                message: `Could not list the asset folder ${root}: ${cause.message}. Fix: check that the share is mounted and readable, then try again.`,
              })
          )
        );

        const ids = entries
          .map((entry) => entry.split(path.sep).join("/"))
          .filter(isOverlayVideo)
          .toSorted((left, right) => left.localeCompare(right));

        yield* Ref.set(scanned, Option.some({ at: now, ids }));

        return ids;
      });

      const previewReady = (assetId: string) =>
        fs
          .exists(path.join(paths.overlayDir(assetId), PREVIEW_FILE))
          .pipe(Effect.orElseSucceed(() => false));

      const previewOf = (assetId: AssetIdValue) =>
        Effect.gen(
          function* previewOfEffect(): Effect.fn.Return<OverlayPreviewValue> {
            if (yield* previewReady(assetId)) {
              return {
                assetId,
                preview: "ready" as const,
                previewUrl: paths.overlayUrl(assetId, PREVIEW_FILE),
              };
            }

            const running = yield* jobs.active("overlay", assetId);

            return Option.match(running, {
              onNone: () => ({ assetId, preview: "none" as const }),
              onSome: (job) => ({
                assetId,
                job,
                preview: "preparing" as const,
              }),
            });
          }
        );

      const overlayPreviews = (assetIds: readonly AssetIdValue[]) =>
        Effect.forEach([...new Set(assetIds)], previewOf, { concurrency: 8 });

      const listOverlays = Effect.gen(function* listOverlaysEffect() {
        const ids = yield* scan;

        return yield* Effect.forEach(
          ids,
          (id) =>
            previewOf(AssetId.make(id)).pipe(
              Effect.map((preview): OverlaySummaryValue => {
                const parts = id.split("/");

                const summary: OverlaySummaryValue = {
                  folder: parts.slice(0, -1).join("/"),
                  id: preview.assetId,
                  name: parts.at(-1) ?? id,
                  preview: preview.preview,
                };

                return preview.previewUrl === undefined
                  ? summary
                  : { ...summary, previewUrl: preview.previewUrl };
              })
            ),
          { concurrency: 8 }
        );
      });

      const check = (assetIds: readonly AssetIdValue[]) =>
        scan.pipe(
          Effect.option,
          Effect.flatMap((known) => {
            const ids = new Set(Option.getOrElse(known, () => assetIds));
            const missing = assetIds.find((assetId) => !ids.has(assetId));

            return missing === undefined
              ? Effect.void
              : Effect.fail(
                  notFound(
                    missing,
                    Option.getOrElse(assetsDir, () => "")
                  )
                );
          })
        );

      const prepareOverlay = (assetId: AssetIdValue) =>
        Effect.gen(function* prepareOverlayEffect() {
          const existing = yield* previewOf(assetId);

          if (existing.preview !== "none") {
            return existing;
          }

          const root = yield* assetsRoot;
          const ids = yield* scan;

          if (!ids.includes(assetId)) {
            return yield* notFound(assetId, root);
          }

          const input = path.join(root, ...assetId.split("/"));
          const dir = paths.overlayDir(assetId);

          const job = yield* jobs.submit("overlay", assetId, (report) =>
            Effect.gen(function* overlayJob() {
              const part = path.join(dir, PREVIEW_PART);

              yield* fs
                .makeDirectory(dir, { recursive: true })
                .pipe(Effect.mapError(dataFailed(dir, "create")));

              const info = yield* probe(input, assetId, {
                lrf: null,
                modifiedUs: 0,
              }).pipe(withSpawner);

              yield* preparePreview(
                {
                  durationUs: info.durationUs,
                  input,
                  mode: "encode",
                  output: part,
                  rotation: 0,
                },
                encoders,
                report
              ).pipe(
                withSpawner,
                Effect.onError(() =>
                  fs.remove(part, { force: true }).pipe(Effect.ignore)
                )
              );

              yield* fs
                .rename(part, path.join(dir, PREVIEW_FILE))
                .pipe(Effect.mapError(dataFailed(dir, "write")));
            })
          );

          return { assetId, job, preview: "preparing" as const };
        });

      return Assets.of({
        check,
        listOverlays,
        overlayPreviews,
        prepareOverlay,
      });
    })
  );
}
