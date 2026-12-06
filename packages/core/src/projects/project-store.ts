import {
  DataFolderFailed,
  Project,
  ProjectChanged,
  ProjectExists,
  ProjectNotFound,
  ProjectUnreadable,
  Revision,
} from "@tape-deck/domain";
import type { ProjectValue } from "@tape-deck/domain";
import type { Result } from "effect";
import {
  Context,
  Effect,
  FileSystem,
  Layer,
  Path,
  Schema,
  Semaphore,
  SynchronizedRef,
} from "effect";

import { TapeDeckConfig } from "../config.js";
import { Events } from "../events/events.js";
import { cachePaths } from "../footage/cache-paths.js";

export const PROJECT_FILE = "project.json";

const ProjectJson = Schema.toCodecJson(Project);

const decodeProject = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ProjectJson)
);

const encodeProject = Schema.encodeEffect(ProjectJson);

export type ProjectStoreError =
  | DataFolderFailed
  | ProjectNotFound
  | ProjectUnreadable;

export type ProjectEdit<E> = (
  project: ProjectValue
) => Result.Result<ProjectValue, E>;

const dataFailed =
  (path: string, doing: string) => (cause: { readonly message: string }) =>
    new DataFolderFailed({
      message: `Could not ${doing} ${path}: ${cause.message}. Fix: check that TAPEDECK_DATA_DIR exists, is writable and has free space.`,
      path,
    });

const unreadable = (file: string) => (cause: { readonly message: string }) =>
  new ProjectUnreadable({
    file,
    message: `Could not read ${file}: ${cause.message}. Fix: repair or remove the file, or restore it from versions/.`,
  });

export class ProjectStore extends Context.Service<
  ProjectStore,
  {
    readonly create: (
      project: ProjectValue
    ) => Effect.Effect<ProjectValue, ProjectExists | DataFolderFailed>;
    readonly get: (
      projectId: string
    ) => Effect.Effect<ProjectValue, ProjectStoreError>;
    readonly update: <E>(
      projectId: string,
      edit: ProjectEdit<E>
    ) => Effect.Effect<ProjectValue, E | ProjectStoreError>;
  }
>()("@tape-deck/core/ProjectStore") {
  static readonly layer = Layer.effect(
    ProjectStore,
    Effect.gen(function* makeProjectStore() {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const events = yield* Events;
      const { dataDir } = yield* TapeDeckConfig;
      const paths = cachePaths(path, dataDir);

      const locks = yield* SynchronizedRef.make(
        new Map<string, Semaphore.Semaphore>()
      );

      const lockOf = (projectId: string) =>
        SynchronizedRef.modify(locks, (all) => {
          const existing = all.get(projectId);

          if (existing !== undefined) {
            return [existing, all];
          }

          const made = Semaphore.makeUnsafe(1);

          return [made, new Map(all).set(projectId, made)];
        });

      const serialized =
        (projectId: string) =>
        <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          Effect.flatMap(lockOf(projectId), (lock) => lock.withPermit(effect));

      const fileOf = (projectId: string) =>
        path.join(paths.projectDir(projectId), PROJECT_FILE);

      const exists = (file: string) =>
        fs.exists(file).pipe(Effect.mapError(dataFailed(file, "read")));

      const get = (projectId: string) =>
        Effect.gen(function* getProject() {
          const file = fileOf(projectId);

          if (!(yield* exists(file))) {
            return yield* new ProjectNotFound({
              message: `There is no project ${projectId} on this host. Fix: call listProjects for the project ids, or createProject to make it.`,
              projectId,
            });
          }

          const text = yield* fs
            .readFileString(file)
            .pipe(Effect.mapError(unreadable(file)));

          return yield* decodeProject(text).pipe(
            Effect.mapError(unreadable(file))
          );
        });

      const write = (project: ProjectValue) =>
        Effect.gen(function* writeProject() {
          const file = fileOf(project.id);
          const part = `${file}.part`;

          const json = yield* encodeProject(project).pipe(
            Effect.mapError(dataFailed(file, "encode"))
          );

          yield* fs
            .makeDirectory(path.dirname(file), { recursive: true })
            .pipe(Effect.mapError(dataFailed(path.dirname(file), "create")));
          yield* fs
            .writeFileString(part, `${JSON.stringify(json, null, 2)}\n`)
            .pipe(Effect.mapError(dataFailed(part, "write")));
          yield* fs
            .rename(part, file)
            .pipe(Effect.mapError(dataFailed(file, "write")));
          yield* events.publish(
            ProjectChanged.make({
              projectId: project.id,
              revision: project.revision,
            })
          );

          return project;
        });

      const create = (project: ProjectValue) =>
        Effect.gen(function* createProject() {
          if (yield* exists(fileOf(project.id))) {
            return yield* new ProjectExists({
              message: `A project with id ${project.id} already exists. Fix: pick another name, or pass an unused \`id\`.`,
              projectId: project.id,
            });
          }

          return yield* write(project);
        }).pipe(serialized(project.id));

      const update = <E>(projectId: string, edit: ProjectEdit<E>) =>
        Effect.gen(function* updateProject() {
          const current = yield* get(projectId);
          const edited = yield* Effect.fromResult(edit(current));

          return yield* write({
            ...edited,
            id: current.id,
            revision: Revision.make(current.revision + 1),
          });
        }).pipe(serialized(projectId));

      return ProjectStore.of({ create, get, update });
    })
  );
}
