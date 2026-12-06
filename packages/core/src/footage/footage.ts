import {
  ClipNotFound,
  ClipUnreadable,
  DataFolderFailed,
  FootageUnavailable,
  Micros,
  TripId,
  TripNotFound,
  clipIdOf,
  clipParts,
} from "@tape-deck/domain";
import type {
  CameraValue,
  ClipIdValue,
  ClipMediaStateValue,
  ClipSummaryValue,
  ClockFixInput,
  JobValue,
  TripClockValue,
  TripIdValue,
} from "@tape-deck/domain";
import {
  ClipInfo,
  THUMBNAIL_POINTS,
  listEncoders,
  makeThumbnail,
  preparePreview,
  probe,
  thumbnailName,
  tripFiles,
} from "@tape-deck/media";
import type {
  ClipInfoValue,
  ThumbnailPoint,
  VideoEncoder,
} from "@tape-deck/media";
import {
  Context,
  DateTime,
  Deferred,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Ref,
  Schema,
  Semaphore,
} from "effect";
import { ChildProcessSpawner } from "effect/process";

import { TapeDeckConfig } from "../config.js";
import { JobQueue } from "../jobs/job-queue.js";
import { PREVIEW_FILE, PREVIEW_PART, cachePaths } from "./cache-paths.js";
import { TripClockFile, clockShifts, withFix } from "./clock.js";

const PROBE_CONCURRENCY = 6;

const INDEX_VERSION = 2;

const IndexEntry = Schema.Struct({
  file: Schema.String,
  info: Schema.NullOr(ClipInfo),
  message: Schema.String,
  modifiedUs: Schema.Finite,
  size: Schema.Finite,
});

type IndexEntryValue = typeof IndexEntry.Type;

const TripIndexFile = Schema.Struct({
  entries: Schema.Array(IndexEntry),
  version: Schema.Literal(INDEX_VERSION),
});

const decodeIndex = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.toCodecJson(TripIndexFile))
);

const encodeIndex = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(TripIndexFile))
);

const decodeClock = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.toCodecJson(TripClockFile))
);

const encodeClock = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(TripClockFile))
);

export interface TripIndex {
  readonly clips: readonly ClipInfoValue[];
  readonly folder: string;
  readonly unreadable: readonly {
    readonly file: string;
    readonly message: string;
  }[];
}

const dataFailed =
  (path: string, doing: string) => (cause: { readonly message: string }) =>
    new DataFolderFailed({
      message: `Could not ${doing} ${path}: ${cause.message}. Fix: check that TAPEDECK_DATA_DIR exists, is writable and has free space.`,
      path,
    });

const unreadableFolder =
  (folder: string) => (cause: { readonly message: string }) =>
    new FootageUnavailable({
      folder,
      message: `Footage folder not available: ${folder} cannot be read (${cause.message}). Prepared clips and saved projects keep working. Fix: mount the footage folder and try again.`,
    });

export const FOOTAGE_ANSWER = "10 seconds";

const previewState = (ready: boolean, preparing: boolean) => {
  if (ready) {
    return "ready" as const;
  }

  return preparing ? ("preparing" as const) : ("none" as const);
};

export class Footage extends Context.Service<
  Footage,
  {
    readonly clipInfo: (
      clipId: ClipIdValue
    ) => Effect.Effect<
      ClipInfoValue,
      FootageUnavailable | ClipNotFound | ClipUnreadable | DataFolderFailed
    >;
    readonly encoders: readonly VideoEncoder[];
    readonly media: (
      clipIds: readonly ClipIdValue[]
    ) => Effect.Effect<readonly ClipMediaStateValue[]>;
    readonly original: (
      clipId: ClipIdValue
    ) => Effect.Effect<
      { readonly info: ClipInfoValue; readonly path: string },
      FootageUnavailable | ClipNotFound | ClipUnreadable | DataFolderFailed
    >;
    readonly listClips: (trip: TripIdValue) => Effect.Effect<
      {
        readonly clips: readonly ClipSummaryValue[];
        readonly trip: TripIdValue;
        readonly unreadable: TripIndex["unreadable"];
      },
      FootageUnavailable | TripNotFound | DataFolderFailed
    >;
    readonly listTrips: Effect.Effect<
      readonly { readonly id: TripIdValue; readonly indexed: boolean }[],
      FootageUnavailable | DataFolderFailed
    >;
    readonly prepare: (clipId: ClipIdValue) => Effect.Effect<
      {
        readonly clipId: ClipIdValue;
        readonly job?: JobValue;
        readonly preview: "none" | "preparing" | "ready";
        readonly previewUrl?: string;
      },
      FootageUnavailable | ClipNotFound | ClipUnreadable | DataFolderFailed
    >;
    readonly setClockFix: (
      trip: TripIdValue,
      camera: CameraValue,
      fix: typeof ClockFixInput.Type
    ) => Effect.Effect<
      TripClockValue,
      FootageUnavailable | TripNotFound | DataFolderFailed
    >;
    readonly thumbnails: (
      clipId: ClipIdValue
    ) => Effect.Effect<
      { readonly clipId: ClipIdValue; readonly thumbnails: readonly string[] },
      FootageUnavailable | ClipNotFound | ClipUnreadable | DataFolderFailed
    >;
  }
>()("@tape-deck/core/Footage") {
  static readonly layer = Layer.effect(
    Footage,
    Effect.gen(function* makeFootage() {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const jobs = yield* JobQueue;
      const { dataDir, footageDir } = yield* TapeDeckConfig;
      const paths = cachePaths(path, dataDir);
      const indexLock = yield* Semaphore.make(1);
      const clockLock = yield* Semaphore.make(1);

      const withSpawner = Effect.provideService(
        ChildProcessSpawner.ChildProcessSpawner,
        spawner
      );

      const encoders = yield* listEncoders.pipe(
        withSpawner,
        Effect.orElseSucceed((): readonly VideoEncoder[] => ["libx264"])
      );

      const rootListing = yield* Ref.make(
        Option.none<Deferred.Deferred<readonly string[], string>>()
      );

      const rootLock = yield* Semaphore.make(1);

      const readRoot = (folder: string) =>
        rootLock
          .withPermit(
            Effect.gen(function* readRootEffect() {
              const running = yield* Ref.get(rootListing);

              if (Option.isSome(running)) {
                return running.value;
              }

              const listing = yield* Deferred.make<readonly string[], string>();

              yield* Ref.set(rootListing, Option.some(listing));
              yield* fs.readDirectory(folder).pipe(
                Effect.mapError((cause) => cause.message),
                Effect.exit,
                Effect.flatMap((exit) => Deferred.done(listing, exit)),
                Effect.ensuring(Ref.set(rootListing, Option.none())),
                Effect.forkDetach
              );

              return listing;
            })
          )
          .pipe(Effect.flatMap(Deferred.await));

      const footageRoot = Effect.gen(function* footageRootEffect() {
        if (Option.isNone(footageDir)) {
          return yield* new FootageUnavailable({
            folder: "",
            message:
              "TAPEDECK_FOOTAGE_DIR is not set, so Tape Deck has no footage folder to read. Prepared clips and saved projects keep working. Fix: set TAPEDECK_FOOTAGE_DIR to the footage folder (today ~/nas/documents/video) and restart tapedeck serve.",
          });
        }

        const folder = footageDir.value;

        const unavailable = (why: string) =>
          new FootageUnavailable({
            folder,
            message: `Footage folder not available: ${folder} ${why}. Prepared clips and saved projects keep working. Fix: mount the NAS (or the drive that holds the footage) and try again.`,
          });

        const names = yield* readRoot(folder).pipe(
          Effect.mapError((cause) =>
            unavailable(
              `cannot be read (${cause}); it is missing or not mounted`
            )
          ),
          Effect.timeoutOrElse({
            duration: FOOTAGE_ANSWER,
            orElse: () =>
              Effect.fail(
                new FootageUnavailable({
                  folder,
                  message: `Footage folder not available: ${folder} did not answer within ${FOOTAGE_ANSWER}. A hung network share does this, and so does a macOS service the first time it reads a network volume, while it waits for permission. Prepared clips and saved projects keep working. Fix: on the host, allow node under System Settings → Privacy & Security → Files & Folders → Network Volumes (or answer the prompt on screen), or remount the share.`,
                })
              ),
          })
        );

        if (!names.some((name) => !name.startsWith("."))) {
          return yield* unavailable(
            "is empty, which usually means the share is not mounted"
          );
        }

        return folder;
      });

      const isDirectory = (target: string) =>
        fs.stat(target).pipe(
          Effect.map((info) => info.type === "Directory"),
          Effect.orElseSucceed(() => false)
        );

      const tripFolder = (trip: TripIdValue) =>
        Effect.gen(function* tripFolderEffect() {
          const root = yield* footageRoot;
          const folder = path.join(root, trip);

          if (!(yield* isDirectory(folder))) {
            return yield* new TripNotFound({
              message: `There is no trip folder ${trip} in ${root}. Fix: call listTrips for the trip names; they match folder names exactly, including case.`,
              trip,
            });
          }

          return folder;
        });

      const writeAtomic = (file: string, text: string) =>
        Effect.gen(function* writeAtomicEffect() {
          const part = `${file}.part`;

          yield* fs.makeDirectory(path.dirname(file), { recursive: true });
          yield* fs.writeFileString(part, text);
          yield* fs.rename(part, file);
        }).pipe(Effect.mapError(dataFailed(file, "write")));

      const readCachedIndex = (trip: TripIdValue) =>
        fs.readFileString(paths.tripIndex(trip)).pipe(
          Effect.flatMap(decodeIndex),
          Effect.map((index) => index.entries),
          Effect.orElseSucceed((): readonly IndexEntryValue[] => [])
        );

      const tripIndex = (trip: TripIdValue) =>
        Effect.gen(function* tripIndexEffect() {
          const folder = yield* tripFolder(trip);

          const names = yield* fs
            .readDirectory(folder)
            .pipe(Effect.mapError(unreadableFolder(folder)));

          const cached = new Map(
            (yield* readCachedIndex(trip)).map((entry) => [entry.file, entry])
          );

          let changed = cached.size === 0;

          const entries = yield* Effect.forEach(
            tripFiles(names),
            ({ file, lrf }) =>
              Effect.gen(function* indexFile() {
                const full = path.join(folder, file);
                const stat = yield* fs.stat(full).pipe(Effect.option);

                const size = Option.match(stat, {
                  onNone: () => -1,
                  onSome: (info) => Number(info.size),
                });

                const modifiedUs = Option.match(
                  stat.pipe(Option.flatMap((info) => info.mtime)),
                  { onNone: () => 0, onSome: (date) => date.getTime() * 1000 }
                );

                const hit = cached.get(file);

                if (
                  hit !== undefined &&
                  hit.size === size &&
                  hit.modifiedUs === modifiedUs &&
                  (hit.info === null || hit.info.lrf === lrf)
                ) {
                  return hit;
                }

                changed = true;

                return yield* probe(full, file, { lrf, modifiedUs }).pipe(
                  withSpawner,
                  Effect.match({
                    onFailure: (failure): IndexEntryValue => ({
                      file,
                      info: null,
                      message: failure.message,
                      modifiedUs,
                      size,
                    }),
                    onSuccess: (info): IndexEntryValue => ({
                      file,
                      info,
                      message: "",
                      modifiedUs,
                      size,
                    }),
                  })
                );
              }),
            { concurrency: PROBE_CONCURRENCY }
          );

          if (changed || entries.length !== cached.size) {
            const text = yield* encodeIndex({
              entries,
              version: INDEX_VERSION,
            }).pipe(
              Effect.mapError(dataFailed(paths.tripIndex(trip), "encode"))
            );

            yield* writeAtomic(paths.tripIndex(trip), text);
          }

          return {
            clips: entries.flatMap((entry) =>
              entry.info === null ? [] : [entry.info]
            ),
            folder,
            unreadable: entries.flatMap((entry) =>
              entry.info === null
                ? [{ file: entry.file, message: entry.message }]
                : []
            ),
          } satisfies TripIndex;
        }).pipe((effect) => indexLock.withPermit(effect));

      const readClock = (trip: TripIdValue) =>
        Effect.gen(function* readClockEffect() {
          const file = paths.clockFile(trip);

          if (
            !(yield* fs
              .exists(file)
              .pipe(Effect.mapError(dataFailed(file, "read"))))
          ) {
            return { fixes: [] };
          }

          return yield* fs
            .readFileString(file)
            .pipe(
              Effect.flatMap(decodeClock),
              Effect.mapError(dataFailed(file, "read the clock fixes in"))
            );
        });

      const existingThumbnails = (trip: string, file: string) =>
        Effect.filter(
          THUMBNAIL_POINTS,
          (point) =>
            fs
              .exists(
                path.join(paths.clipDir(trip, file), thumbnailName(point))
              )
              .pipe(Effect.orElseSucceed(() => false)),
          { concurrency: 3 }
        ).pipe(
          Effect.map((points) =>
            points.map((point) =>
              paths.clipUrl(trip, file, thumbnailName(point))
            )
          )
        );

      const previewReady = (trip: string, file: string) =>
        fs
          .exists(path.join(paths.clipDir(trip, file), PREVIEW_FILE))
          .pipe(Effect.orElseSucceed(() => false));

      const writeThumbnails = (
        folder: string,
        info: ClipInfoValue,
        trip: string,
        points: readonly ThumbnailPoint[]
      ) =>
        Effect.gen(function* writeThumbnailsEffect() {
          const dir = paths.clipDir(trip, info.file);

          yield* fs
            .makeDirectory(dir, { recursive: true })
            .pipe(Effect.mapError(dataFailed(dir, "create")));

          for (const point of points) {
            const output = path.join(dir, thumbnailName(point));
            const part = path.join(dir, `part-${thumbnailName(point)}`);

            yield* makeThumbnail({
              durationUs: info.durationUs,
              input: path.join(folder, info.lrf ?? info.file),
              output: part,
              point,
            }).pipe(withSpawner);
            yield* fs
              .rename(part, output)
              .pipe(Effect.mapError(dataFailed(output, "write")));
          }
        });

      const missingPoints = (trip: string, file: string) =>
        Effect.filter(
          THUMBNAIL_POINTS,
          (point) =>
            fs
              .exists(
                path.join(paths.clipDir(trip, file), thumbnailName(point))
              )
              .pipe(
                Effect.map((exists) => !exists),
                Effect.orElseSucceed(() => true)
              ),
          { concurrency: 3 }
        );

      const startThumbnailJob = (
        trip: TripIdValue,
        folder: string,
        clips: readonly ClipInfoValue[]
      ) =>
        jobs.submit("thumbnails", trip, (report) =>
          Effect.gen(function* thumbnailJob() {
            for (const [index, info] of clips.entries()) {
              const points = yield* missingPoints(trip, info.file);

              if (points.length > 0) {
                yield* writeThumbnails(folder, info, trip, points).pipe(
                  Effect.catch((error) => Effect.logWarning(error.message))
                );
              }

              yield* report((index + 1) / clips.length);
            }
          })
        );

      const summaries = (
        trip: TripIdValue,
        index: TripIndex,
        clock: Pick<TripClockValue, "fixes">
      ) =>
        Effect.gen(function* summariesEffect() {
          const shifts = clockShifts(clock.fixes, index.clips);

          return yield* Effect.forEach(
            index.clips,
            (info) =>
              Effect.gen(function* clipSummary() {
                const clipId = clipIdOf(trip, info.file);
                const ready = yield* previewReady(trip, info.file);
                const preparing = yield* jobs.active("prepare", clipId);
                const takenUs = info.shotAtUs + (shifts.get(info.camera) ?? 0);

                const summary: ClipSummaryValue = {
                  camera: info.camera,
                  durationUs: Micros.make(info.durationUs),
                  file: info.file,
                  hdr: info.hdr,
                  height: info.height,
                  id: clipId,
                  orientation:
                    info.height > info.width ? "portrait" : "landscape",
                  preview: previewState(ready, Option.isSome(preparing)),
                  takenAt: DateTime.makeUnsafe(Math.floor(takenUs / 1000)),
                  thumbnails: yield* existingThumbnails(trip, info.file),
                  trip,
                  width: info.width,
                };

                return ready
                  ? {
                      ...summary,
                      previewUrl: paths.clipUrl(trip, info.file, PREVIEW_FILE),
                    }
                  : summary;
              }),
            { concurrency: 8 }
          );
        });

      const listClips = (trip: TripIdValue) =>
        Effect.gen(function* listClipsEffect() {
          const index = yield* tripIndex(trip);
          const clock = yield* readClock(trip);

          const clips = (yield* summaries(trip, index, clock)).toSorted(
            (left, right) =>
              DateTime.toEpochMillis(left.takenAt) -
                DateTime.toEpochMillis(right.takenAt) ||
              (left.file < right.file ? -1 : 1)
          );

          const complete = new Set(
            clips.flatMap((clip) =>
              clip.thumbnails.length === THUMBNAIL_POINTS.length
                ? [clip.file]
                : []
            )
          );

          const lacking = index.clips.filter(
            (info) => !complete.has(info.file)
          );

          if (lacking.length > 0) {
            yield* startThumbnailJob(trip, index.folder, lacking);
          }

          return { clips, trip, unreadable: index.unreadable };
        });

      const listTrips = Effect.gen(function* listTripsEffect() {
        const root = yield* footageRoot;

        const names = yield* fs
          .readDirectory(root)
          .pipe(Effect.mapError(unreadableFolder(root)));

        const trips = yield* Effect.filter(
          names.filter((name) => !name.startsWith(".")),
          (name) => isDirectory(path.join(root, name)),
          { concurrency: 8 }
        );

        return yield* Effect.forEach(
          trips.toSorted((left, right) => left.localeCompare(right)),
          (name) =>
            fs.exists(paths.tripIndex(name)).pipe(
              Effect.orElseSucceed(() => false),
              Effect.map((indexed) => ({ id: TripId.make(name), indexed }))
            ),
          { concurrency: 8 }
        );
      });

      const findClip = (clipId: ClipIdValue) =>
        Effect.gen(function* findClipEffect() {
          const { file, trip } = clipParts(clipId);

          const index = yield* tripIndex(trip).pipe(
            Effect.catchTag("TripNotFound", (failure) =>
              Effect.fail(
                new ClipNotFound({
                  clipId,
                  message: `${failure.message} So clip ${clipId} does not exist.`,
                })
              )
            )
          );

          const info = index.clips.find((clip) => clip.file === file);

          if (info !== undefined) {
            return { folder: index.folder, info, trip };
          }

          const broken = index.unreadable.find((entry) => entry.file === file);

          if (broken !== undefined) {
            return yield* new ClipUnreadable({
              file: clipId,
              message: broken.message,
            });
          }

          return yield* new ClipNotFound({
            clipId,
            message: `Trip ${trip} has no video file named ${file}. Fix: call listClips for the trip and use a clip id from it.`,
          });
        });

      const thumbnails = (clipId: ClipIdValue) =>
        Effect.gen(function* thumbnailsEffect() {
          const { file, trip } = clipParts(clipId);
          const ready = yield* existingThumbnails(trip, file);

          if (ready.length === THUMBNAIL_POINTS.length) {
            return { clipId, thumbnails: ready };
          }

          const found = yield* findClip(clipId);
          const points = yield* missingPoints(trip, file);

          yield* writeThumbnails(found.folder, found.info, trip, points).pipe(
            Effect.catchTag("MediaFailed", (failure) =>
              Effect.fail(
                new ClipUnreadable({ file: clipId, message: failure.message })
              )
            )
          );

          return { clipId, thumbnails: yield* existingThumbnails(trip, file) };
        });

      const previewWork =
        (folder: string, trip: string, info: ClipInfoValue) =>
        (report: (fraction: number) => Effect.Effect<void>) =>
          Effect.gen(function* previewWorkEffect() {
            const dir = paths.clipDir(trip, info.file);
            const part = path.join(dir, PREVIEW_PART);
            const output = path.join(dir, PREVIEW_FILE);

            const removePart = fs
              .remove(part, { force: true })
              .pipe(Effect.ignore);

            yield* fs
              .makeDirectory(dir, { recursive: true })
              .pipe(Effect.mapError(dataFailed(dir, "create")));

            yield* preparePreview(
              {
                durationUs: info.durationUs,
                input: path.join(folder, info.lrf ?? info.file),
                mode:
                  info.lrf !== null && info.rotation === 0 ? "copy" : "encode",
                output: part,
                rotation: info.rotation,
              },
              encoders,
              report
            ).pipe(
              withSpawner,
              Effect.onError(() => removePart)
            );

            yield* fs
              .rename(part, output)
              .pipe(Effect.mapError(dataFailed(output, "write")));
          });

      const prepare = (clipId: ClipIdValue) =>
        Effect.gen(function* prepareEffect() {
          const { file, trip } = clipParts(clipId);

          if (yield* previewReady(trip, file)) {
            return {
              clipId,
              preview: "ready" as const,
              previewUrl: paths.clipUrl(trip, file, PREVIEW_FILE),
            };
          }

          const running = yield* jobs.active("prepare", clipId);

          if (Option.isSome(running)) {
            return {
              clipId,
              job: running.value,
              preview: "preparing" as const,
            };
          }

          const found = yield* findClip(clipId);

          const job = yield* jobs.submit(
            "prepare",
            clipId,
            previewWork(found.folder, trip, found.info)
          );

          return { clipId, job, preview: "preparing" as const };
        });

      const setClockFix = (
        trip: TripIdValue,
        camera: CameraValue,
        fix: typeof ClockFixInput.Type
      ) =>
        Effect.gen(function* setClockFixEffect() {
          yield* tripFolder(trip);

          const next = withFix(yield* readClock(trip), camera, fix);
          const file = paths.clockFile(trip);

          const text = yield* encodeClock(next).pipe(
            Effect.mapError(dataFailed(file, "encode"))
          );

          yield* writeAtomic(file, text);

          return { fixes: next.fixes, trip };
        }).pipe((effect) => clockLock.withPermit(effect));

      const clipInfo = (clipId: ClipIdValue) =>
        findClip(clipId).pipe(Effect.map((found) => found.info));

      const original = (clipId: ClipIdValue) =>
        findClip(clipId).pipe(
          Effect.map((found) => ({
            info: found.info,
            path: path.join(found.folder, found.info.file),
          }))
        );

      const tripMedia = (trip: TripIdValue, files: readonly string[]) =>
        Effect.gen(function* tripMediaEffect() {
          const cached = yield* readCachedIndex(trip);

          const clock = yield* readClock(trip).pipe(
            Effect.orElseSucceed((): Pick<TripClockValue, "fixes"> => ({
              fixes: [],
            }))
          );

          const infos = cached.flatMap((entry) =>
            entry.info === null ? [] : [entry.info]
          );

          const shifts = clockShifts(clock.fixes, infos);
          const byFile = new Map(infos.map((info) => [info.file, info]));

          return yield* Effect.forEach(
            files,
            (file) =>
              Effect.gen(function* clipMedia() {
                const clipId = clipIdOf(trip, file);
                const ready = yield* previewReady(trip, file);
                const preparing = yield* jobs.active("prepare", clipId);
                const info = byFile.get(file);

                const made = yield* existingThumbnails(trip, file);

                const base: ClipMediaStateValue = {
                  clipId,
                  preview: previewState(ready, Option.isSome(preparing)),
                  thumbnails: made,
                };

                const withUrl: ClipMediaStateValue = ready
                  ? {
                      ...base,
                      previewUrl: paths.clipUrl(trip, file, PREVIEW_FILE),
                    }
                  : base;

                const state: ClipMediaStateValue =
                  info === undefined
                    ? withUrl
                    : {
                        ...withUrl,
                        durationUs: Micros.make(info.durationUs),
                        fps: info.fps,
                        takenAt: DateTime.makeUnsafe(
                          Math.floor(
                            (info.shotAtUs + (shifts.get(info.camera) ?? 0)) /
                              1000
                          )
                        ),
                      };

                return state;
              }),
            { concurrency: 8 }
          );
        });

      const media = (clipIds: readonly ClipIdValue[]) =>
        Effect.gen(function* mediaEffect() {
          const byTrip = new Map<TripIdValue, string[]>();

          for (const clipId of new Set(clipIds)) {
            const { file, trip } = clipParts(clipId);
            byTrip.set(trip, [...(byTrip.get(trip) ?? []), file]);
          }

          const found = yield* Effect.forEach(
            [...byTrip],
            ([trip, files]) => tripMedia(trip, files),
            { concurrency: 4 }
          );

          return found.flat();
        });

      return Footage.of({
        clipInfo,
        encoders,
        media,
        original,
        listClips,
        listTrips,
        prepare,
        setClockFix,
        thumbnails,
      });
    })
  );
}
