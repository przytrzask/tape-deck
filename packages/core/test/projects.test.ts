import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, FileSystem, Option, Path, Schema } from "effect";

import { TapeDeckConfig } from "../src/config.js";
import { listProjects } from "../src/handlers/projects.js";

const withDataDir = <A, E, R>(
  body: (dataDir: string) => Effect.Effect<A, E, R>
) =>
  Effect.gen(function* withTemporaryDataDir() {
    const fs = yield* FileSystem.FileSystem;
    const dataDir = yield* fs.makeTempDirectoryScoped();

    return yield* body(dataDir).pipe(
      Effect.provide(
        TapeDeckConfig.configLayer({
          assetsDir: Option.none(),
          dataDir,
          footageDir: Option.none(),
          host: "127.0.0.1",
          port: 5177,
        })
      )
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const writeProject = (dataDir: string, folder: string, content: string) =>
  Effect.gen(function* writeProjectFile() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = path.join(dataDir, "projects", folder);
    yield* fs.makeDirectory(directory, { recursive: true });
    yield* fs.writeFileString(path.join(directory, "project.json"), content);
  });

describe("listProjects", () => {
  it.effect("answers an empty list before any project exists", () =>
    withDataDir(() =>
      Effect.gen(function* answersEmptyList() {
        expect(yield* listProjects.handler({})).toEqual([]);
      })
    )
  );

  it.effect.prop(
    "lists every saved project once, sorted by name",
    {
      names: Schema.Array(Schema.String).check(Schema.isMaxLength(8)),
    },
    ({ names }) =>
      withDataDir((dataDir) =>
        Effect.gen(function* listsSavedProjects() {
          yield* Effect.forEach(
            names,
            (name, index) =>
              writeProject(
                dataDir,
                `p-${index}`,
                JSON.stringify({
                  id: `p-${index}`,
                  name,
                  revision: index,
                  schemaVersion: 1,
                })
              ),
            { discard: true }
          );

          const projects = yield* listProjects.handler({});

          expect(projects.map((project) => project.name)).toEqual(
            names.toSorted((left, right) => (left < right ? -1 : 1))
          );
          expect(new Set(projects.map((project) => project.id)).size).toBe(
            names.length
          );
        })
      ),
    { arbitrary: { runs: 20 } }
  );

  it.effect("names the file it cannot read and how to fix it", () =>
    withDataDir((dataDir) =>
      Effect.gen(function* namesUnreadableFile() {
        yield* writeProject(dataDir, "broken", "{ not json");

        const failure = yield* Effect.flip(listProjects.handler({}));

        expect(failure._tag).toBe("ProjectUnreadable");
        expect(failure.file).toMatch(/projects\/broken\/project\.json$/u);
        expect(failure.message).toContain("Fix:");
      })
    )
  );
});
