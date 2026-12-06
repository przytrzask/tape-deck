import { Context, Effect, FileSystem, Layer, Path } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const SCRIPT = new URL(
  "../../../../scripts/make-fixture-footage.sh",
  import.meta.url
).pathname;

export const FIXTURE_TRIP = "fixture-trip";

export const SECOND_TRIP = "second-trip";

export class FixtureFootage extends Context.Service<
  FixtureFootage,
  { readonly root: string; readonly trip: string }
>()("@tape-deck/media/testing/FixtureFootage") {
  static readonly layer = Layer.effect(
    FixtureFootage,
    Effect.gen(function* makeFixtureFootage() {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const root = yield* fs.makeTempDirectoryScoped();

      const output = yield* spawner.string(
        ChildProcess.make("bash", [SCRIPT, root]),
        { includeStderr: true }
      );

      const files = yield* fs.readDirectory(path.join(root, FIXTURE_TRIP));

      if (!files.includes("IMG_0001.MOV")) {
        return yield* Effect.die(
          `scripts/make-fixture-footage.sh did not write the fixture trip. Output: ${output}`
        );
      }

      return { root, trip: path.join(root, FIXTURE_TRIP) };
    })
  );
}
