import { implement } from "@tape-deck/capability/implement";
import {
  ProjectSummary,
  ProjectUnreadable,
  listProjectsContract,
} from "@tape-deck/domain/contracts";
import { Array as Arr, Effect, FileSystem, Order, Path, Schema } from "effect";

import { TapeDeckConfig } from "../config.js";

const decodeSummary = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ProjectSummary)
);

const byName = Order.mapInput(
  Order.String,
  (project: typeof ProjectSummary.Type) => project.name
);

const unreadable = (file: string) => (cause: { readonly message: string }) =>
  new ProjectUnreadable({
    file,
    message: `Could not read ${file}: ${cause.message}. Fix: repair or remove the file, or restore it from versions/.`,
  });

const readSummary = (file: string) =>
  Effect.gen(function* readProjectSummary() {
    const fs = yield* FileSystem.FileSystem;

    if (!(yield* fs.exists(file).pipe(Effect.mapError(unreadable(file))))) {
      return [];
    }

    const text = yield* fs
      .readFileString(file)
      .pipe(Effect.mapError(unreadable(file)));

    return [yield* decodeSummary(text).pipe(Effect.mapError(unreadable(file)))];
  });

export const listProjects = implement(listProjectsContract, () =>
  Effect.gen(function* listProjectsHandler() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { dataDir } = yield* TapeDeckConfig;
    const root = path.join(dataDir, "projects");

    if (!(yield* fs.exists(root).pipe(Effect.mapError(unreadable(root))))) {
      return [];
    }

    const entries = yield* fs
      .readDirectory(root)
      .pipe(Effect.mapError(unreadable(root)));

    const found = yield* Effect.forEach(
      entries,
      (entry) => readSummary(path.join(root, entry, "project.json")),
      { concurrency: 8 }
    );

    return Arr.sort(found.flat(), byName);
  })
);
