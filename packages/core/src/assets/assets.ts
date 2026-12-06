import {
  AssetId,
  AssetNotFound,
  AssetsUnavailable,
  DataFolderFailed,
  Micros,
  blendHint,
  isGreenScreen,
  isInstrumental,
  musicTitle,
} from "@tape-deck/domain";
import type {
  JobValue,
  MusicPreviewValue,
  MusicSummaryValue,
  OverlaySummaryValue,
} from "@tape-deck/domain";
import {
  MUSIC_PREVIEW_FILE,
  MUSIC_PREVIEW_PART,
  OVERLAY_INFO_FILE,
  OVERLAY_THUMBNAIL_FILE,
  OverlayInfo,
  listEncoders,
  makeOverlayCopy,
  makeOverlayThumbnail,
  measureBrightness,
  measureGreenShare,
  overlayCopyFile,
  overlayCopyPart,
  prepareMusicPreview,
  probeAudio,
  probeOverlay,
} from "@tape-deck/media";
import type { OverlayInfoValue, VideoEncoder } from "@tape-deck/media";
import {
  Clock,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Ref,
  Schema,
} from "effect";
import { ChildProcessSpawner } from "effect/process";

import { TapeDeckConfig } from "../config.js";
import { cachePaths } from "../footage/cache-paths.js";
import { JobQueue } from "../jobs/job-queue.js";
import {
  SAMPLE_BYTES,
  contentKey,
  duplicateIds,
  isOverlayVideo,
  samplePoints,
  sizeTwins,
} from "./overlay-index.js";

export { isOverlayVideo } from "./overlay-index.js";

export const OVERLAY_THUMBNAILS_SUBJECT = "overlays";

const NAMED_TRANSPARENT = /alpha/iu;

const decodeInfo = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OverlayInfo)
);

const encodeInfo = Schema.encodeEffect(Schema.fromJsonString(OverlayInfo));

const AUDIO = /\.(?:wav|mp3|m4a|aac|aif|aiff|flac)$/iu;

const SOUND_EFFECTS = /^sfx$/iu;

const RESCAN_MS = 5 * 60 * 1000;

type AssetIdValue = typeof AssetId.Type;

export interface OverlayPreviewValue {
  readonly assetId: AssetIdValue;
  readonly job?: JobValue;
  readonly preview: "none" | "preparing" | "ready";
  readonly previewUrl?: string;
}

const visiblePath = (relative: string) =>
  relative
    .split("/")
    .every((segment) => segment !== "" && !segment.startsWith("."));

export const isMusicFile = (relative: string) =>
  AUDIO.test(relative) &&
  visiblePath(relative) &&
  !relative.split("/").some((segment) => SOUND_EFFECTS.test(segment));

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

const musicNotFound = (assetId: string, root: string) =>
  new AssetNotFound({
    assetId,
    message: `There is no music track ${assetId} in ${root}. Fix: call listMusic and use an id from it.`,
  });

export interface MusicFile {
  readonly durationUs: number;
  readonly path: string;
}

export class Assets extends Context.Service<
  Assets,
  {
    readonly check: (
      assetIds: readonly AssetIdValue[]
    ) => Effect.Effect<void, AssetNotFound>;
    readonly checkMusic: (
      assetId: AssetIdValue
    ) => Effect.Effect<void, AssetNotFound>;
    readonly listMusic: Effect.Effect<
      readonly MusicSummaryValue[],
      AssetsUnavailable | DataFolderFailed
    >;
    readonly musicFile: (
      assetId: AssetIdValue
    ) => Effect.Effect<
      MusicFile,
      AssetsUnavailable | AssetNotFound | DataFolderFailed
    >;
    readonly musicPreview: (
      assetId: AssetIdValue
    ) => Effect.Effect<MusicPreviewValue>;
    readonly listOverlays: Effect.Effect<
      readonly OverlaySummaryValue[],
      AssetsUnavailable | DataFolderFailed
    >;
    readonly overlayPreviews: (
      assetIds: readonly AssetIdValue[]
    ) => Effect.Effect<readonly OverlayPreviewValue[]>;
    readonly prepareMusic: (
      assetId: AssetIdValue
    ) => Effect.Effect<
      MusicPreviewValue,
      AssetsUnavailable | AssetNotFound | DataFolderFailed
    >;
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
        Option.none<{
          readonly at: number;
          readonly hidden: ReadonlySet<string>;
          readonly ids: readonly string[];
        }>()
      );

      const contentKeys = yield* Ref.make(new Map<string, string>());

      const rescanning = yield* Ref.make(false);

      const durations = yield* Ref.make(new Map<string, number>());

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

      const sampleKey = (file: string, size: number) =>
        Effect.scoped(
          Effect.gen(function* sampleKeyEffect() {
            const handle = yield* fs.open(file, { flag: "r" });

            const samples = yield* Effect.forEach(samplePoints(size), (at) =>
              handle
                .seek(BigInt(at), "start")
                .pipe(
                  Effect.andThen(handle.readAlloc(SAMPLE_BYTES)),
                  Effect.map(Option.getOrElse(() => new Uint8Array()))
                )
            );

            return contentKey(size, samples);
          })
        );

      const duplicatesIn = (root: string, overlays: readonly string[]) =>
        Effect.gen(function* duplicatesInEffect() {
          const sized = yield* Effect.forEach(
            overlays,
            (id) =>
              fs.stat(path.join(root, ...id.split("/"))).pipe(
                Effect.map((info) =>
                  Option.some({ id, size: Number(info.size) })
                ),
                Effect.orElseSucceed(() =>
                  Option.none<{ readonly id: string; readonly size: number }>()
                )
              ),
            { concurrency: 16 }
          );

          const videos = sized.flatMap(Option.toArray);
          const twins = new Set(sizeTwins(videos));

          const keyed = yield* Effect.forEach(
            videos.filter((video) => twins.has(video.id)),
            (video) =>
              Effect.gen(function* keyOf() {
                const memo = `${video.id}|${video.size}`;
                const known = (yield* Ref.get(contentKeys)).get(memo);

                if (known !== undefined) {
                  return Option.some({ id: video.id, key: known });
                }

                const key = yield* sampleKey(
                  path.join(root, ...video.id.split("/")),
                  video.size
                ).pipe(Effect.option);

                if (Option.isSome(key)) {
                  yield* Ref.update(contentKeys, (keys) =>
                    new Map(keys).set(memo, key.value)
                  );
                }

                return key.pipe(
                  Option.map((value) => ({ id: video.id, key: value }))
                );
              }),
            { concurrency: 4 }
          );

          return duplicateIds(keyed.flatMap(Option.toArray));
        });

      const rescan = (root: string) =>
        Effect.gen(function* rescanEffect() {
          const now = yield* Clock.currentTimeMillis;

          const entries = yield* fs
            .readDirectory(root, { recursive: true })
            .pipe(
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
            .filter((entry) => isOverlayVideo(entry) || isMusicFile(entry))
            .toSorted((left, right) => left.localeCompare(right));

          const hidden = yield* duplicatesIn(root, ids.filter(isOverlayVideo));
          const fresh = { at: now, hidden, ids };

          yield* Ref.set(scanned, Option.some(fresh));

          return fresh;
        });

      const scanIndex = Effect.gen(function* scanEffect() {
        const root = yield* assetsRoot;
        const now = yield* Clock.currentTimeMillis;
        const last = yield* Ref.get(scanned);

        if (Option.isNone(last)) {
          return yield* rescan(root);
        }

        if (
          now - last.value.at >= RESCAN_MS &&
          !(yield* Ref.getAndSet(rescanning, true))
        ) {
          yield* Effect.forkDetach(
            rescan(root).pipe(
              Effect.tapError((cause) =>
                Effect.logWarning(
                  `Could not rescan the asset folder: ${cause.message}`
                )
              ),
              Effect.ignore,
              Effect.ensuring(Ref.set(rescanning, false))
            )
          );
        }

        return last.value;
      });

      const scan = scanIndex.pipe(Effect.map((found) => found.ids));

      const exists = (file: string) =>
        fs.exists(file).pipe(Effect.orElseSucceed(() => false));

      const readyCopy = (assetId: string) =>
        Effect.gen(function* readyCopyEffect() {
          for (const alpha of [true, false]) {
            const name = overlayCopyFile(alpha);

            if (yield* exists(path.join(paths.overlayDir(assetId), name))) {
              return Option.some(name);
            }
          }

          return Option.none<string>();
        });

      const savedInfo = (assetId: string) =>
        fs
          .readFileString(
            path.join(paths.overlayDir(assetId), OVERLAY_INFO_FILE)
          )
          .pipe(Effect.flatMap(decodeInfo), Effect.option);

      const saveInfo = (assetId: string, info: OverlayInfoValue) =>
        Effect.gen(function* saveInfoEffect() {
          const dir = paths.overlayDir(assetId);

          yield* fs
            .makeDirectory(dir, { recursive: true })
            .pipe(Effect.mapError(dataFailed(dir, "create")));

          const text = yield* encodeInfo(info).pipe(Effect.orDie);

          yield* fs
            .writeFileString(path.join(dir, OVERLAY_INFO_FILE), text)
            .pipe(Effect.mapError(dataFailed(dir, "write")));
        });

      const originalOf = (root: string, assetId: string) =>
        path.join(root, ...assetId.split("/"));

      const infoOf = (root: string, assetId: string) =>
        Effect.gen(function* infoOfEffect() {
          const saved = yield* savedInfo(assetId);

          if (Option.isSome(saved)) {
            return saved.value;
          }

          const info = yield* probeOverlay(originalOf(root, assetId)).pipe(
            withSpawner
          );

          yield* saveInfo(assetId, info);

          return info;
        });

      const thumbnailFor = (root: string, assetId: string) =>
        Effect.gen(function* thumbnailForEffect() {
          const output = path.join(
            paths.overlayDir(assetId),
            OVERLAY_THUMBNAIL_FILE
          );

          const info = yield* infoOf(root, assetId);

          if (!(yield* exists(output))) {
            yield* makeOverlayThumbnail({
              info,
              input: originalOf(root, assetId),
              output,
            }).pipe(withSpawner);
          }

          if (
            !info.alpha &&
            (info.brightness === undefined || info.greenShare === undefined)
          ) {
            const brightness =
              info.brightness ??
              (yield* measureBrightness(output).pipe(withSpawner));

            const greenShare =
              info.greenShare ??
              (yield* measureGreenShare(output).pipe(withSpawner));

            yield* saveInfo(assetId, { ...info, brightness, greenShare });
          }
        });

      const previewOf = (assetId: AssetIdValue) =>
        Effect.gen(
          function* previewOfEffect(): Effect.fn.Return<OverlayPreviewValue> {
            const copy = yield* readyCopy(assetId);

            if (Option.isSome(copy)) {
              return {
                assetId,
                preview: "ready" as const,
                previewUrl: paths.overlayUrl(assetId, copy.value),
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

      const overlayIds = scan.pipe(
        Effect.map((ids) => ids.filter(isOverlayVideo))
      );

      const musicIds = scan.pipe(Effect.map((ids) => ids.filter(isMusicFile)));

      const overlayPreviews = (assetIds: readonly AssetIdValue[]) =>
        Effect.forEach([...new Set(assetIds)], previewOf, { concurrency: 8 });

      const makeThumbnails = (root: string, ids: readonly string[]) =>
        jobs.submit("thumbnails", OVERLAY_THUMBNAILS_SUBJECT, (report) =>
          Effect.forEach(
            ids.entries(),
            ([index, id]) =>
              thumbnailFor(root, id).pipe(
                Effect.tapError((cause) =>
                  Effect.logWarning(
                    `No thumbnail for the overlay ${id}: ${cause.message}`
                  )
                ),
                Effect.ignore,
                Effect.andThen(report((index + 1) / ids.length))
              ),
            { discard: true }
          )
        );

      const summaryOf = (id: string) =>
        Effect.gen(
          function* summaryOfEffect(): Effect.fn.Return<OverlaySummaryValue> {
            const preview = yield* previewOf(AssetId.make(id));
            const info = yield* savedInfo(id);
            const parts = id.split("/");

            const transparent = Option.match(info, {
              onNone: () => NAMED_TRANSPARENT.test(id),
              onSome: (known) => known.alpha,
            });

            const brightness = Option.getOrUndefined(info)?.brightness;
            const greenShare = Option.getOrUndefined(info)?.greenShare;
            const greenScreen = !transparent && isGreenScreen(greenShare);

            const thumbnail = yield* exists(
              path.join(paths.overlayDir(id), OVERLAY_THUMBNAIL_FILE)
            );

            const measured =
              thumbnail &&
              (transparent ||
                (brightness !== undefined && greenShare !== undefined));

            const summary: OverlaySummaryValue = {
              blend:
                transparent || greenScreen
                  ? "NORMAL"
                  : blendHint(id, brightness),
              folder: parts.slice(0, -1).join("/"),
              greenScreen,
              id: preview.assetId,
              name: parts.at(-1) ?? id,
              preview: preview.preview,
              transparent,
            };

            const previewed =
              preview.previewUrl === undefined
                ? summary
                : { ...summary, previewUrl: preview.previewUrl };

            return measured
              ? {
                  ...previewed,
                  thumbnailUrl: paths.overlayUrl(id, OVERLAY_THUMBNAIL_FILE),
                }
              : previewed;
          }
        );

      const listOverlays = Effect.gen(function* listOverlaysEffect() {
        const root = yield* assetsRoot;
        const found = yield* scanIndex;

        const ids = found.ids.filter(
          (id) => isOverlayVideo(id) && !found.hidden.has(id)
        );

        const summaries = yield* Effect.forEach(ids, summaryOf, {
          concurrency: 8,
        });

        const missing = summaries
          .filter((summary) => summary.thumbnailUrl === undefined)
          .map((summary) => summary.id);

        const running = yield* jobs.active(
          "thumbnails",
          OVERLAY_THUMBNAILS_SUBJECT
        );

        if (missing.length > 0 && Option.isNone(running)) {
          yield* makeThumbnails(root, missing);
        }

        return summaries;
      });

      const check = (assetIds: readonly AssetIdValue[]) =>
        overlayIds.pipe(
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
          const ids = yield* overlayIds;

          if (!ids.includes(assetId)) {
            return yield* notFound(assetId, root);
          }

          const input = originalOf(root, assetId);
          const dir = paths.overlayDir(assetId);

          const job = yield* jobs.submit("overlay", assetId, (report) =>
            Effect.gen(function* overlayJob() {
              const info = yield* infoOf(root, assetId);
              const part = path.join(dir, overlayCopyPart(info.alpha));

              yield* thumbnailFor(root, assetId).pipe(
                Effect.tapError((cause) =>
                  Effect.logWarning(
                    `No thumbnail for the overlay ${assetId}: ${cause.message}`
                  )
                ),
                Effect.ignore
              );

              yield* makeOverlayCopy(
                { info, input, output: part },
                encoders,
                report
              ).pipe(
                withSpawner,
                Effect.onError(() =>
                  fs.remove(part, { force: true }).pipe(Effect.ignore)
                )
              );

              yield* fs
                .rename(part, path.join(dir, overlayCopyFile(info.alpha)))
                .pipe(Effect.mapError(dataFailed(dir, "write")));
            })
          );

          return { assetId, job, preview: "preparing" as const };
        });

      const remembered = (assetId: string) =>
        Ref.get(durations).pipe(
          Effect.map((known) => Option.fromUndefinedOr(known.get(assetId)))
        );

      const remember = (assetId: string, durationUs: number) =>
        Ref.update(durations, (known) =>
          new Map(known).set(assetId, durationUs)
        );

      const lengthFrom = (assetId: string, file: string) =>
        Effect.gen(function* lengthFromEffect() {
          const known = yield* remembered(assetId);

          if (Option.isSome(known)) {
            return known.value;
          }

          const info = yield* probeAudio(file).pipe(withSpawner);

          yield* remember(assetId, info.durationUs);

          return info.durationUs;
        });

      const musicReady = (assetId: string) =>
        fs
          .exists(path.join(paths.musicDir(assetId), MUSIC_PREVIEW_FILE))
          .pipe(Effect.orElseSucceed(() => false));

      const musicPreview = (assetId: AssetIdValue) =>
        Effect.gen(
          function* musicPreviewEffect(): Effect.fn.Return<MusicPreviewValue> {
            const title = musicTitle(assetId);

            if (yield* musicReady(assetId)) {
              const file = path.join(
                paths.musicDir(assetId),
                MUSIC_PREVIEW_FILE
              );

              const durationUs = yield* lengthFrom(assetId, file).pipe(
                Effect.option
              );

              const ready: MusicPreviewValue = {
                assetId,
                preview: "ready",
                previewUrl: paths.musicUrl(assetId, MUSIC_PREVIEW_FILE),
                title,
              };

              return Option.match(durationUs, {
                onNone: () => ready,
                onSome: (us) => ({ ...ready, durationUs: Micros.make(us) }),
              });
            }

            const known = yield* remembered(assetId);
            const running = yield* jobs.active("music", assetId);

            const base: MusicPreviewValue = Option.match(running, {
              onNone: () => ({ assetId, preview: "none" as const, title }),
              onSome: (job) => ({
                assetId,
                job,
                preview: "preparing" as const,
                title,
              }),
            });

            return Option.match(known, {
              onNone: () => base,
              onSome: (us) => ({ ...base, durationUs: Micros.make(us) }),
            });
          }
        );

      const listMusic = Effect.gen(function* listMusicEffect() {
        const root = yield* assetsRoot;
        const ids = yield* musicIds;

        const listed = yield* Effect.forEach(
          ids,
          (id) =>
            Effect.gen(function* musicEntry() {
              const durationUs = yield* lengthFrom(
                id,
                path.join(root, ...id.split("/"))
              ).pipe(Effect.option);

              if (Option.isNone(durationUs)) {
                yield* Effect.logWarning(
                  `Left ${id} out of the music list: ffprobe found no audio length in it.`
                );

                return Option.none<MusicSummaryValue>();
              }

              const preview = yield* musicPreview(AssetId.make(id));
              const parts = id.split("/");
              const name = parts.at(-1) ?? id;

              const summary: MusicSummaryValue = {
                durationUs: Micros.make(durationUs.value),
                folder: parts.slice(0, -1).join("/"),
                id: preview.assetId,
                instrumental: isInstrumental(name),
                name,
                preview: preview.preview,
                title: preview.title,
              };

              return Option.some(
                preview.previewUrl === undefined
                  ? summary
                  : { ...summary, previewUrl: preview.previewUrl }
              );
            }),
          { concurrency: 4 }
        );

        return listed.flatMap(Option.toArray);
      });

      const checkMusic = (assetId: AssetIdValue) =>
        musicIds.pipe(
          Effect.option,
          Effect.flatMap((known) =>
            Option.isNone(known) || known.value.includes(assetId)
              ? Effect.void
              : Effect.fail(
                  musicNotFound(
                    assetId,
                    Option.getOrElse(assetsDir, () => "")
                  )
                )
          )
        );

      const musicFile = (assetId: AssetIdValue) =>
        Effect.gen(function* musicFileEffect() {
          const root = yield* assetsRoot;
          const ids = yield* musicIds;

          if (!ids.includes(assetId)) {
            return yield* musicNotFound(assetId, root);
          }

          const file = path.join(root, ...assetId.split("/"));

          const durationUs = yield* lengthFrom(assetId, file).pipe(
            Effect.mapError(
              (cause) =>
                new AssetsUnavailable({
                  folder: root,
                  message: `Could not read the music track ${file}: ${cause.message}`,
                })
            )
          );

          return { durationUs, path: file };
        });

      const prepareMusic = (assetId: AssetIdValue) =>
        Effect.gen(function* prepareMusicEffect() {
          const existing = yield* musicPreview(assetId);

          if (existing.preview !== "none") {
            return existing;
          }

          const found = yield* musicFile(assetId);
          const dir = paths.musicDir(assetId);

          const job = yield* jobs.submit("music", assetId, (report) =>
            Effect.gen(function* musicJob() {
              const part = path.join(dir, MUSIC_PREVIEW_PART);

              yield* fs
                .makeDirectory(dir, { recursive: true })
                .pipe(Effect.mapError(dataFailed(dir, "create")));

              yield* prepareMusicPreview(
                {
                  durationUs: found.durationUs,
                  input: found.path,
                  output: part,
                },
                report
              ).pipe(
                withSpawner,
                Effect.onError(() =>
                  fs.remove(part, { force: true }).pipe(Effect.ignore)
                )
              );

              yield* fs
                .rename(part, path.join(dir, MUSIC_PREVIEW_FILE))
                .pipe(Effect.mapError(dataFailed(dir, "write")));
            })
          );

          return {
            ...existing,
            durationUs: Micros.make(found.durationUs),
            job,
            preview: "preparing" as const,
          };
        });

      return Assets.of({
        check,
        checkMusic,
        listMusic,
        listOverlays,
        musicFile,
        musicPreview,
        overlayPreviews,
        prepareMusic,
        prepareOverlay,
      });
    })
  );
}
