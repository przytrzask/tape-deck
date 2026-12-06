import {
  DataFolderFailed,
  EditRejected,
  Project,
  ProjectChanged,
  ProjectExists,
  ProjectNotFound,
  ProjectUnreadable,
  Revision,
} from "@tape-deck/domain";
import type { EditHistoryValue, ProjectValue } from "@tape-deck/domain";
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

import { AgentEdits } from "../agents/agent-edits.js";
import { Caller, isAgent } from "../agents/caller.js";
import { TapeDeckConfig } from "../config.js";
import { Events } from "../events/events.js";
import { cachePaths } from "../footage/cache-paths.js";

export const PROJECT_FILE = "project.json";

export const HISTORY_LIMIT = 100;

interface History {
  readonly redo: readonly ProjectValue[];
  readonly undo: readonly ProjectValue[];
}

const NO_HISTORY: History = { redo: [], undo: [] };

export type HistoryStep = "redo" | "undo";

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
    readonly history: (projectId: string) => Effect.Effect<EditHistoryValue>;
    readonly replace: <E, R>(
      projectId: string,
      replacement: (current: ProjectValue) => Effect.Effect<ProjectValue, E, R>
    ) => Effect.Effect<ProjectValue, E | ProjectStoreError, R>;
    readonly step: (
      projectId: string,
      direction: HistoryStep
    ) => Effect.Effect<ProjectValue, EditRejected | ProjectStoreError>;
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
      const agentEdits = yield* AgentEdits;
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

      const histories = yield* SynchronizedRef.make(new Map<string, History>());

      const historyOf = (projectId: string) =>
        SynchronizedRef.get(histories).pipe(
          Effect.map((all) => all.get(projectId) ?? NO_HISTORY)
        );

      const setHistory = (projectId: string, next: History) =>
        SynchronizedRef.update(histories, (all) =>
          new Map(all).set(projectId, next)
        );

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

      const noteCaller = (projectId: string) =>
        Effect.gen(function* noteCallerEffect() {
          const caller = yield* Caller;

          if (isAgent(caller)) {
            yield* agentEdits.record(caller, projectId);
          }
        });

      const commit = <E, R>(
        projectId: string,
        change: (current: ProjectValue) => Effect.Effect<ProjectValue, E, R>
      ) =>
        Effect.gen(function* commitProject() {
          const current = yield* get(projectId);
          const edited = yield* change(current);

          const saved = yield* write({
            ...edited,
            id: current.id,
            revision: Revision.make(current.revision + 1),
          });

          const past = yield* historyOf(projectId);

          yield* setHistory(projectId, {
            redo: [],
            undo: [...past.undo, current].slice(-HISTORY_LIMIT),
          });

          return saved;
        }).pipe(serialized(projectId));

      const update = <E>(projectId: string, edit: ProjectEdit<E>) =>
        commit(projectId, (current) => Effect.fromResult(edit(current))).pipe(
          Effect.tap(() => noteCaller(projectId))
        );

      const replace = <E, R>(
        projectId: string,
        replacement: (
          current: ProjectValue
        ) => Effect.Effect<ProjectValue, E, R>
      ) => commit(projectId, replacement);

      const step = (projectId: string, direction: HistoryStep) =>
        Effect.gen(function* stepHistory() {
          const current = yield* get(projectId);
          const past = yield* historyOf(projectId);
          const from = direction === "undo" ? past.undo : past.redo;
          const target = from.at(-1);

          if (target === undefined) {
            return yield* new EditRejected({
              message: `There is nothing to ${direction} in ${projectId}. The host keeps the last ${HISTORY_LIMIT} edits in memory and forgets them on restart. Fix: check \`history\` in the project snapshot before calling ${direction}, or restore a saved version.`,
              projectId,
            });
          }

          const saved = yield* write({
            ...target,
            id: current.id,
            revision: Revision.make(current.revision + 1),
          });

          const rest = from.slice(0, -1);

          const other = [
            ...(direction === "undo" ? past.redo : past.undo),
            current,
          ].slice(-HISTORY_LIMIT);

          yield* setHistory(
            projectId,
            direction === "undo"
              ? { redo: other, undo: rest }
              : { redo: rest, undo: other }
          );

          return saved;
        }).pipe(
          serialized(projectId),
          Effect.tap(() => noteCaller(projectId))
        );

      const history = (projectId: string) =>
        historyOf(projectId).pipe(
          Effect.map((past) => ({
            redo: past.redo.length,
            undo: past.undo.length,
          }))
        );

      return ProjectStore.of({ create, get, history, replace, step, update });
    })
  );
}
