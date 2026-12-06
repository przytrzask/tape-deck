import {
  ClipId,
  ExportSummary,
  Micros,
  RenderFailed,
  exportFileName,
  exportNumberOf,
  exportSize,
  exportedLabel,
  filmFrames,
  filmSamples,
  planProject,
} from "@tape-deck/domain";
import type {
  AssetId,
  AssetNotFound,
  AssetsUnavailable,
  ClipNotFound,
  ClipUnreadable,
  DataFolderFailed,
  ExportSummaryValue,
  FootageUnavailable,
  FilmPlan,
  ProjectValue,
} from "@tape-deck/domain";
import { makeExportCopy, mixAudio } from "@tape-deck/media";
import type { ClipInfoValue, MixMusic, MixSegment } from "@tape-deck/media";
import {
  Clock,
  DateTime,
  Effect,
  FileSystem,
  Option,
  Path,
  Predicate,
  Schedule,
  Schema,
} from "effect";
import type { Duration } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { Assets } from "../assets/assets.js";
import { TapeDeckConfig } from "../config.js";
import { cachePaths } from "../footage/cache-paths.js";
import { Footage } from "../footage/footage.js";
import { overlaysOf, snapshotOf } from "../handlers/edits.js";
import { Versions } from "../projects/versions.js";
import { Renderer } from "../render/renderer.js";
import type { FilmSource } from "../render/renderer.js";
import { JobQueue } from "./job-queue.js";
import type { JobReport } from "./job-queue.js";

export const COPY_SHARE = 0.2;

export const RENDER_SHARE = 0.7;

export const RETRY_EVERY: Duration.Input = "10 seconds";

const MARGIN_US = 1_000_000;

export interface CopyRange {
  readonly clipId: string;
  readonly durationUs: number;
  readonly startUs: number;
}

export const copyRanges = (
  plan: FilmPlan,
  lengthOf: (clipId: string) => number
): readonly CopyRange[] => {
  const ranges = new Map<string, { from: number; to: number }>();

  for (const segment of plan.segments) {
    const outUs = segment.inUs + (segment.endUs - segment.startUs);
    const known = ranges.get(segment.source);

    ranges.set(segment.source, {
      from: Math.min(known?.from ?? segment.inUs, segment.inUs),
      to: Math.max(known?.to ?? outUs, outUs),
    });
  }

  return [...ranges].map(([clipId, { from, to }]) => {
    const startUs = from >= MARGIN_US ? from - MARGIN_US : 0;
    const endUs = Math.min(lengthOf(clipId), to + MARGIN_US);

    return {
      clipId,
      durationUs: Math.max(endUs, to) - startUs,
      startUs,
    };
  });
};

export const gainOf = (project: ProjectValue, timelineClipId: string) =>
  Option.getOrElse(
    Option.flatMap(
      Option.fromUndefinedOr(
        project.clips.find((clip) => clip.id === timelineClipId)
      ),
      (clip) => clip.sound
    ),
    () => project.clipSound
  );

export const mixSegments = (
  project: ProjectValue,
  plan: FilmPlan,
  sounds: ReadonlyMap<
    string,
    { readonly file: string; readonly startUs: number }
  >
): readonly MixSegment[] =>
  plan.segments.map((segment) => {
    const sound = sounds.get(segment.source);

    return {
      endUs: segment.endUs,
      gain: gainOf(project, segment.clipId),
      sound:
        sound === undefined
          ? null
          : { file: sound.file, fromUs: segment.inUs - sound.startUs },
      startUs: segment.startUs,
    };
  });

const exportFailed =
  (step: string, fix: string) => (cause: { readonly message: string }) =>
    new RenderFailed({
      message: `The export failed to ${step}: ${cause.message}. Fix: ${fix}`,
      step,
    });

const DATA_FIX =
  "check that TAPEDECK_DATA_DIR is writable and has free space, then export again.";

type ExportStepFailure =
  | AssetNotFound
  | AssetsUnavailable
  | ClipNotFound
  | ClipUnreadable
  | DataFolderFailed
  | FootageUnavailable
  | RenderFailed;

const whileUnavailable = (failure: ExportStepFailure) =>
  Predicate.isTagged(failure, "FootageUnavailable") ||
  Predicate.isTagged(failure, "AssetsUnavailable");

const waiting =
  (report: JobReport, fraction: number) => (failure: ExportStepFailure) =>
    whileUnavailable(failure)
      ? report(
          fraction,
          `Waiting, retrying every ${RETRY_EVERY}: ${failure.message}`
        )
      : Effect.void;

const encodeSummary = Schema.encodeEffect(Schema.toCodecJson(ExportSummary));

const decodeSummary = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.toCodecJson(ExportSummary))
);

export const listExportFiles = (projectId: string) =>
  Effect.gen(function* listExportFilesEffect() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { dataDir } = yield* TapeDeckConfig;
    const dir = cachePaths(path, dataDir).exportsDir(projectId);

    if (!(yield* fs.exists(dir).pipe(Effect.orElseSucceed(() => false)))) {
      return [];
    }

    const names = yield* fs
      .readDirectory(dir)
      .pipe(Effect.orElseSucceed((): readonly string[] => []));

    const summaries = yield* Effect.forEach(
      names.filter(
        (name) =>
          name.endsWith(".json") &&
          Number.isFinite(exportNumberOf(name.replace(/\.json$/u, ".mp4")))
      ),
      (name) =>
        fs.readFileString(path.join(dir, name)).pipe(
          Effect.flatMap(decodeSummary),
          Effect.map(Option.some),
          Effect.orElseSucceed(() => Option.none<ExportSummaryValue>())
        ),
      { concurrency: 4 }
    );

    return summaries
      .flatMap(Option.toArray)
      .toSorted((a, b) => b.number - a.number);
  });

const awaitPreview = (assetId: typeof AssetId.Type) =>
  Effect.gen(function* awaitOverlay() {
    const assets = yield* Assets;
    const jobs = yield* JobQueue;
    const preview = yield* assets.prepareOverlay(assetId);

    if (preview.preview === "ready" || preview.job === undefined) {
      return yield* Effect.void;
    }

    const finished = yield* jobs
      .await(preview.job.id)
      .pipe(
        Effect.mapError(
          exportFailed(
            "prepare an overlay",
            "list the overlays with listOverlays, then export again."
          )
        )
      );

    return yield* finished.state === "done"
      ? Effect.void
      : Effect.fail(
          new RenderFailed({
            message: `The preview copy of overlay ${assetId} could not be made (${finished.message ?? finished.state}). Fix: check the overlay video plays, or remove it from the look, then export again.`,
            step: "prepare",
          })
        );
  });

const musicOf = (project: ProjectValue) =>
  Effect.gen(function* musicOfEffect(): Effect.fn.Return<
    MixMusic | null,
    AssetNotFound | AssetsUnavailable | DataFolderFailed,
    Assets
  > {
    if (Option.isNone(project.music) || project.music.value.gain <= 0) {
      return null;
    }

    const { assetId, gain } = project.music.value;
    const assets = yield* Assets;
    const found = yield* assets.musicFile(assetId);

    return { durationUs: found.durationUs, file: found.path, gain };
  });

export const exportWork = (project: ProjectValue) => (report: JobReport) =>
  Effect.gen(function* runExport() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const footage = yield* Footage;
    const versions = yield* Versions;
    const renderer = yield* Renderer;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const { dataDir } = yield* TapeDeckConfig;
    const paths = cachePaths(path, dataDir);
    const startedAt = yield* Clock.currentTimeMillis;
    const plan = planProject(project);
    const { fps } = project.settings;
    const frames = filmFrames(plan.durationUs, fps);
    const size = exportSize(project.settings);
    const work = paths.exportWorkDir(project.id);
    const exportsDir = paths.exportsDir(project.id);

    const withSpawner = Effect.provideService(
      ChildProcessSpawner.ChildProcessSpawner,
      spawner
    );

    if (frames <= 0) {
      return yield* new RenderFailed({
        message: `Project ${project.id} has no clips on its timeline, so there is nothing to export. Fix: add clips with addClip, then export again.`,
        step: "plan",
      });
    }

    const sourceIds = [
      ...new Set(plan.segments.map((segment) => segment.source)),
    ];

    const originals = yield* Effect.forEach(
      sourceIds,
      (clipId) =>
        footage
          .original(ClipId.make(clipId))
          .pipe(Effect.map((found) => [clipId, found] as const)),
      { concurrency: 1 }
    ).pipe(
      Effect.tapError(waiting(report, 0)),
      Effect.retry({
        schedule: Schedule.spaced(RETRY_EVERY),
        while: whileUnavailable,
      })
    );

    yield* Effect.forEach(overlaysOf(project), awaitPreview, {
      discard: true,
    }).pipe(
      Effect.tapError(waiting(report, 0)),
      Effect.retry({
        schedule: Schedule.spaced(RETRY_EVERY),
        while: whileUnavailable,
      })
    );

    const music = yield* musicOf(project).pipe(
      Effect.tapError(waiting(report, 0)),
      Effect.retry({
        schedule: Schedule.spaced(RETRY_EVERY),
        while: whileUnavailable,
      })
    );

    yield* report(0);

    const infos = new Map<string, { info: ClipInfoValue; path: string }>(
      originals
    );

    const ranges = copyRanges(
      plan,
      (clipId) => infos.get(clipId)?.info.durationUs ?? 0
    );

    const totalUs = ranges.reduce((sum, range) => sum + range.durationUs, 0);

    yield* fs
      .remove(work, { force: true, recursive: true })
      .pipe(Effect.ignore);
    yield* fs
      .makeDirectory(work, { recursive: true })
      .pipe(Effect.mapError(exportFailed("create its work folder", DATA_FIX)));

    const sources: FilmSource[] = [];
    const sounds = new Map<string, { file: string; startUs: number }>();
    let copiedUs = 0;

    for (const [index, range] of ranges.entries()) {
      const found = infos.get(range.clipId);

      if (found !== undefined) {
        const video = path.join(work, `copy-${index + 1}.mp4`);
        const audio = path.join(work, `copy-${index + 1}.wav`);
        const before = copiedUs;

        yield* makeExportCopy(
          {
            audio: found.info.hasAudio ? audio : null,
            durationUs: range.durationUs,
            edge: Math.max(size.width, size.height),
            fps,
            input: found.path,
            rotation: found.info.rotation,
            startUs: range.startUs,
            video,
          },
          footage.encoders,
          (fraction) =>
            report(
              (COPY_SHARE * (before + fraction * range.durationUs)) /
                Math.max(1, totalUs)
            )
        ).pipe(
          withSpawner,
          Effect.mapError(
            exportFailed(
              "make an export copy",
              "check that the footage folder is mounted and the clip plays, then export again."
            )
          )
        );

        copiedUs += range.durationUs;
        sources.push({
          clipId: range.clipId,
          fps,
          startUs: range.startUs,
          url: paths.exportWorkUrl(project.id, `copy-${index + 1}.mp4`),
        });

        if (found.info.hasAudio) {
          sounds.set(range.clipId, { file: audio, startUs: range.startUs });
        }
      }
    }

    yield* report(COPY_SHARE);

    const video = path.join(work, "video.mp4");

    yield* renderer.film(
      {
        fps,
        frames,
        height: size.height,
        output: video,
        snapshot: yield* snapshotOf(project),
        sources,
        width: size.width,
      },
      (done) => report(COPY_SHARE + (RENDER_SHARE * done) / frames)
    );

    yield* report(COPY_SHARE + RENDER_SHARE);

    const known = yield* listExportFiles(project.id);
    const number = Math.max(0, ...known.map((entry) => entry.number)) + 1;
    const name = exportFileName(project.id, number);
    const file = path.join(exportsDir, name);
    const part = path.join(work, `${name}.part.mp4`);
    const mixStart = COPY_SHARE + RENDER_SHARE;

    yield* mixAudio(
      {
        music,
        output: part,
        samples: filmSamples(frames, fps),
        segments: mixSegments(project, plan, sounds),
        video,
      },
      (fraction) => report(mixStart + (1 - mixStart) * fraction)
    ).pipe(
      withSpawner,
      Effect.mapError(
        exportFailed(
          "mix the sound",
          "read the ffmpeg error, then export again."
        )
      )
    );

    yield* fs
      .makeDirectory(exportsDir, { recursive: true })
      .pipe(
        Effect.mapError(exportFailed("create the exports folder", DATA_FIX))
      );
    yield* fs
      .rename(part, file)
      .pipe(Effect.mapError(exportFailed("save the MP4", DATA_FIX)));

    const version = yield* versions
      .saveSnapshot(project, exportedLabel(number))
      .pipe(Effect.mapError(exportFailed("save its version", DATA_FIX)));

    const stat = yield* fs
      .stat(file)
      .pipe(Effect.mapError(exportFailed("read the MP4", DATA_FIX)));

    const finishedAt = yield* Clock.currentTimeMillis;

    const summary: ExportSummaryValue = {
      file,
      filmUs: Micros.make(plan.durationUs),
      fps,
      frames,
      height: size.height,
      name,
      number,
      projectId: project.id,
      savedAt: yield* DateTime.now,
      seconds: Math.max(0, finishedAt - startedAt) / 1000,
      sizeBytes: Number(stat.size),
      url: paths.exportUrl(project.id, name),
      versionId: version.id,
      width: size.width,
    };

    const json = yield* encodeSummary(summary).pipe(
      Effect.mapError(exportFailed("describe the MP4", "report this bug."))
    );

    yield* fs
      .writeFileString(
        path.join(exportsDir, name.replace(/\.mp4$/u, ".json")),
        `${JSON.stringify(json, null, 2)}\n`
      )
      .pipe(Effect.mapError(exportFailed("describe the MP4", DATA_FIX)));

    return summary;
  }).pipe(
    Effect.ensuring(
      Effect.gen(function* cleanUp() {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { dataDir } = yield* TapeDeckConfig;

        yield* fs
          .remove(cachePaths(path, dataDir).exportWorkDir(project.id), {
            force: true,
            recursive: true,
          })
          .pipe(Effect.ignore);
      })
    )
  );
