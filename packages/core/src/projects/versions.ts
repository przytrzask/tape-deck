import {
  DataFolderFailed,
  Micros,
  Version,
  VersionNotFound,
  VersionsChanged,
  filmLengthUs,
  versionIdOf,
  versionNumberOf,
} from "@tape-deck/domain";
import type {
  ProjectValue,
  VersionSummaryValue,
  VersionValue,
} from "@tape-deck/domain";
import {
  Context,
  DateTime,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Schedule,
  Schema,
  Semaphore,
  SynchronizedRef,
} from "effect";

import { AgentEdits } from "../agents/agent-edits.js";
import { sessionLabel } from "../agents/caller.js";
import { TapeDeckConfig } from "../config.js";
import { Events } from "../events/events.js";
import { cachePaths } from "../footage/cache-paths.js";
import { ProjectStore } from "./project-store.js";
import type { ProjectStoreError } from "./project-store.js";

export const VERSIONS_DIR = "versions";

const VersionJson = Schema.toCodecJson(Version);

const decodeVersion = Schema.decodeUnknownEffect(
  Schema.fromJsonString(VersionJson)
);

const encodeVersion = Schema.encodeEffect(VersionJson);

const dataFailed =
  (path: string, doing: string) => (cause: { readonly message: string }) =>
    new DataFolderFailed({
      message: `Could not ${doing} ${path}: ${cause.message}. Fix: check that TAPEDECK_DATA_DIR exists, is writable and has free space.`,
      path,
    });

export interface VersionsOptions {
  readonly idleAfter: Duration.Input;
  readonly sweepEvery: Duration.Input;
}

export const AGENT_IDLE: VersionsOptions = {
  idleAfter: "30 minutes",
  sweepEvery: "1 minute",
};

const LABEL_LIMIT = 120;

export const restoredLabel = (version: VersionSummaryValue) =>
  `before restoring ${String(version.number).padStart(4, "0")} · ${version.label}`.slice(
    0,
    LABEL_LIMIT
  );

export class Versions extends Context.Service<
  Versions,
  {
    readonly closeSession: (
      session: string
    ) => Effect.Effect<readonly VersionSummaryValue[]>;
    readonly get: (
      projectId: string,
      versionId: string
    ) => Effect.Effect<VersionValue, VersionNotFound | ProjectStoreError>;
    readonly list: (
      projectId: string
    ) => Effect.Effect<readonly VersionSummaryValue[], ProjectStoreError>;
    readonly restore: (
      projectId: string,
      versionId: string
    ) => Effect.Effect<ProjectValue, VersionNotFound | ProjectStoreError>;
    readonly save: (
      projectId: string,
      label: string
    ) => Effect.Effect<VersionSummaryValue, ProjectStoreError>;
    readonly saveSnapshot: (
      project: ProjectValue,
      label: string
    ) => Effect.Effect<VersionSummaryValue, ProjectStoreError>;
  }
>()("@tape-deck/core/Versions") {
  static readonly layerWith = (options: VersionsOptions) =>
    Layer.effect(
      Versions,
      Effect.gen(function* makeVersions() {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const store = yield* ProjectStore;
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

        const serialized =
          (projectId: string) =>
          <A, E, R>(effect: Effect.Effect<A, E, R>) =>
            Effect.flatMap(lockOf(projectId), (lock) =>
              lock.withPermit(effect)
            );

        const dirOf = (projectId: string) =>
          path.join(paths.projectDir(projectId), VERSIONS_DIR);

        const files = (projectId: string) =>
          Effect.gen(function* versionFiles() {
            const dir = dirOf(projectId);

            if (
              !(yield* fs
                .exists(dir)
                .pipe(Effect.mapError(dataFailed(dir, "read"))))
            ) {
              return [];
            }

            const names = yield* fs
              .readDirectory(dir)
              .pipe(Effect.mapError(dataFailed(dir, "read")));

            return names
              .filter((name) => name.endsWith(".json"))
              .map((name) => name.slice(0, -".json".length))
              .filter((id) => Number.isFinite(versionNumberOf(id)))
              .toSorted((a, b) => versionNumberOf(b) - versionNumberOf(a));
          });

        const read = (projectId: string, versionId: string) =>
          Effect.gen(function* readVersion() {
            const file = path.join(dirOf(projectId), `${versionId}.json`);

            const text = yield* fs
              .readFileString(file)
              .pipe(Effect.mapError(dataFailed(file, "read")));

            return yield* decodeVersion(text).pipe(
              Effect.mapError(dataFailed(file, "decode"))
            );
          });

        const get = (projectId: string, versionId: string) =>
          Effect.gen(function* getVersion() {
            yield* store.get(projectId);

            const known = yield* files(projectId);

            if (!known.includes(versionId)) {
              return yield* new VersionNotFound({
                message: `Project ${projectId} has no version ${versionId}. Fix: call listVersions for the version ids.`,
                projectId,
                versionId,
              });
            }

            return yield* read(projectId, versionId);
          });

        const list = (projectId: string) =>
          Effect.gen(function* listVersions() {
            yield* store.get(projectId);

            const known = yield* files(projectId);

            return yield* Effect.forEach(
              known,
              (versionId) =>
                Effect.map(
                  read(projectId, versionId),
                  (version) => version.summary
                ),
              { concurrency: 1 }
            );
          });

        const write = (project: ProjectValue, label: string) =>
          Effect.gen(function* writeVersion() {
            const known = yield* files(project.id);
            const number = Math.max(0, ...known.map(versionNumberOf)) + 1;
            const id = versionIdOf(number, label);
            const dir = dirOf(project.id);
            const file = path.join(dir, `${id}.json`);
            const part = `${file}.part`;

            const version: VersionValue = {
              project,
              summary: {
                clips: project.clips.length,
                filmUs: Micros.make(filmLengthUs(project)),
                id,
                label,
                number,
                projectId: project.id,
                revision: project.revision,
                savedAt: yield* DateTime.now,
              },
            };

            const json = yield* encodeVersion(version).pipe(
              Effect.mapError(dataFailed(file, "encode"))
            );

            yield* fs
              .makeDirectory(dir, { recursive: true })
              .pipe(Effect.mapError(dataFailed(dir, "create")));
            yield* fs
              .writeFileString(part, `${JSON.stringify(json, null, 2)}\n`)
              .pipe(Effect.mapError(dataFailed(part, "write")));
            yield* fs
              .rename(part, file)
              .pipe(Effect.mapError(dataFailed(file, "write")));
            yield* agentEdits.saved(project.id);
            yield* events.publish(
              VersionsChanged.make({ projectId: project.id })
            );

            return version.summary;
          }).pipe(serialized(project.id));

        const save = (projectId: string, label: string) =>
          Effect.flatMap(store.get(projectId), (project) =>
            write(project, label)
          );

        const restore = (projectId: string, versionId: string) =>
          Effect.gen(function* restoreVersion() {
            const version = yield* get(projectId, versionId);

            return yield* store.replace(projectId, (current) =>
              Effect.as(
                write(current, restoredLabel(version.summary)),
                version.project
              )
            );
          });

        const closeSession = (session: string) =>
          Effect.gen(function* closeAgentSession() {
            const taken = yield* agentEdits.take(session);

            if (Option.isNone(taken)) {
              return [];
            }

            const label = sessionLabel(taken.value.caller);

            return yield* Effect.forEach(
              taken.value.projects,
              (projectId) =>
                save(projectId, label).pipe(
                  Effect.asSome,
                  Effect.catch((error) =>
                    Effect.as(
                      Effect.logWarning(
                        `Could not save the agent's edits to ${projectId} as a version: ${error.message}`
                      ),
                      Option.none<VersionSummaryValue>()
                    )
                  )
                ),
              { concurrency: 1 }
            ).pipe(Effect.map((saved) => saved.flatMap(Option.toArray)));
          });

        const closeIdle = agentEdits
          .idle(Duration.toMillis(options.idleAfter))
          .pipe(
            Effect.flatMap((sessions) =>
              Effect.forEach(sessions, closeSession, { discard: true })
            )
          );

        yield* closeIdle.pipe(
          Effect.repeat(Schedule.spaced(options.sweepEvery)),
          Effect.forkScoped
        );

        yield* Effect.addFinalizer(() =>
          agentEdits.open.pipe(
            Effect.flatMap((sessions) =>
              Effect.forEach(sessions, closeSession, { discard: true })
            )
          )
        );

        return Versions.of({
          closeSession,
          get,
          list,
          restore,
          save,
          saveSnapshot: write,
        });
      })
    );

  static readonly layer = Versions.layerWith(AGENT_IDLE);
}
