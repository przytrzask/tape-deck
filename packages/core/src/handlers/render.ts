import { implement } from "@tape-deck/capability/implement";
import {
  ASPECT_RATIO,
  ClipId,
  Micros,
  RenderFailed,
  planProject,
  segmentsAt,
} from "@tape-deck/domain";
import type {
  AssetId,
  JobValue,
  ProjectValue,
  StillValue,
} from "@tape-deck/domain";
import {
  getStillContract,
  listExportsContract,
  startExportContract,
} from "@tape-deck/domain/contracts";
import { Effect, FileSystem, Option, Path } from "effect";
import { Base64 } from "effect/encoding";
import type { ChildProcessSpawner } from "effect/process";

import { Assets } from "../assets/assets.js";
import { TapeDeckConfig } from "../config.js";
import { cachePaths } from "../footage/cache-paths.js";
import { Footage } from "../footage/footage.js";
import { exportWork, listExportFiles } from "../jobs/export.js";
import { JobQueue } from "../jobs/job-queue.js";
import { ProjectStore } from "../projects/project-store.js";
import { Versions } from "../projects/versions.js";
import { Renderer } from "../render/renderer.js";
import { snapshotOf } from "./edits.js";

export const STILL_EDGE = 1280;

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

export const stillSize = (project: ProjectValue, edge: number) => {
  const ratio = ASPECT_RATIO[project.settings.aspect];

  return ratio >= 1
    ? { height: even(edge / ratio), width: even(edge) }
    : { height: even(edge), width: even(edge * ratio) };
};

const notReady = (what: string, cause: string) =>
  new RenderFailed({
    message: `The preview copy of ${what} is not ready: ${cause}. Fix: mount the footage or asset folder, prepare it (prepareClip, listOverlays), then ask for the still again.`,
    step: "prepare",
  });

const awaitJob = (what: string, job: JobValue | undefined) =>
  job === undefined
    ? Effect.void
    : Effect.gen(function* awaitPreviewJob() {
        const jobs = yield* JobQueue;

        return yield* jobs.await(job.id);
      }).pipe(
        Effect.mapError((missing) => notReady(what, missing.message)),
        Effect.flatMap((finished) =>
          finished.state === "done"
            ? Effect.void
            : Effect.fail(
                notReady(
                  what,
                  `its ${finished.kind} job ${finished.state}${finished.message === undefined ? "" : ` (${finished.message})`}`
                )
              )
        )
      );

const prepareClip = (clipId: string) =>
  Effect.gen(function* prepareClipPreview() {
    const footage = yield* Footage;

    const preview = yield* footage
      .prepare(ClipId.make(clipId))
      .pipe(Effect.mapError((error) => notReady(clipId, error.message)));

    if (preview.preview !== "ready") {
      yield* awaitJob(clipId, preview.job);
    }
  });

const prepareOverlay = (assetId: typeof AssetId.Type) =>
  Effect.gen(function* prepareOverlayPreview() {
    const assets = yield* Assets;

    const preview = yield* assets
      .prepareOverlay(assetId)
      .pipe(Effect.mapError((error) => notReady(assetId, error.message)));

    if (preview.preview !== "ready") {
      yield* awaitJob(assetId, preview.job);
    }
  });

const projectToRender = (projectId: string, versionId: string | undefined) =>
  versionId === undefined
    ? ProjectStore.use((store) => store.get(projectId))
    : Versions.use((versions) => versions.get(projectId, versionId)).pipe(
        Effect.map((version) => version.project)
      );

export const getStill = implement(
  getStillContract,
  ({ projectId, tUs, versionId, width }) =>
    Effect.gen(function* getStillHandler() {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const renderer = yield* Renderer;
      const { dataDir } = yield* TapeDeckConfig;
      const paths = cachePaths(path, dataDir);
      const project = yield* projectToRender(projectId, versionId);
      const plan = planProject(project);

      if (plan.durationUs <= 0) {
        return yield* new RenderFailed({
          message: `Project ${projectId} has no clips on its timeline, so there is no frame to render. Fix: add clips with addClip, then ask again.`,
          step: "plan",
        });
      }

      const at = Math.min(Math.max(0, tUs), plan.durationUs - 1);
      const [active] = segmentsAt(plan, at);

      if (active !== undefined) {
        yield* prepareClip(active.segment.source);

        yield* Effect.forEach(
          active.segment.look.effects.flatMap((effect) =>
            effect.enabled ? Option.toArray(effect.overlay) : []
          ),
          prepareOverlay,
          { discard: true }
        );
      }

      const snapshot = yield* snapshotOf(project);
      const size = stillSize(project, width ?? STILL_EDGE);

      const jpeg = yield* renderer.still({
        height: size.height,
        snapshot,
        tUs: at,
        width: size.width,
      });

      const name = `${versionId ?? `r${project.revision}`}-${at}-${size.width}x${size.height}.jpg`;
      const dir = paths.stillDir(project.id);
      const file = path.join(dir, name);

      const saveFailed = (cause: { readonly message: string }) =>
        new RenderFailed({
          message: `Could not save the still to ${file}: ${cause.message}. Fix: check that TAPEDECK_DATA_DIR is writable and has free space.`,
          step: "save",
        });

      yield* fs
        .makeDirectory(dir, { recursive: true })
        .pipe(Effect.mapError(saveFailed));
      yield* fs.writeFile(file, jpeg).pipe(Effect.mapError(saveFailed));

      const still: StillValue = {
        file,
        height: size.height,
        jpeg: Base64.encode(jpeg),
        projectId: project.id,
        revision: project.revision,
        tUs: Micros.make(at),
        url: paths.stillUrl(project.id, name),
        width: size.width,
      };

      return versionId === undefined ? still : { ...still, versionId };
    })
);

export const startExport = implement(
  startExportContract,
  ({ projectId, versionId }) =>
    Effect.gen(function* startExportHandler() {
      const jobs = yield* JobQueue;
      const project = yield* projectToRender(projectId, versionId);

      if (planProject(project).durationUs <= 0) {
        return yield* new RenderFailed({
          message: `Project ${projectId} has no clips on its timeline, so there is nothing to export. Fix: add clips with addClip, then export again.`,
          step: "plan",
        });
      }

      const services = yield* Effect.context<
        | Assets
        | ChildProcessSpawner.ChildProcessSpawner
        | FileSystem.FileSystem
        | Footage
        | JobQueue
        | Path.Path
        | ProjectStore
        | Renderer
        | TapeDeckConfig
        | Versions
      >();

      return yield* jobs.submit("export", project.id, (report) =>
        exportWork(project)(report).pipe(Effect.provideContext(services))
      );
    })
);

export const listExports = implement(listExportsContract, ({ projectId }) =>
  ProjectStore.use((store) => store.get(projectId)).pipe(
    Effect.andThen(listExportFiles(projectId))
  )
);
