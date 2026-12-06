import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import {
  ClockClear,
  ClockRealStart,
  ClockShift,
  TripId,
  clipIdOf,
} from "@tape-deck/domain";
import type { ClipSummaryValue } from "@tape-deck/domain";
import {
  FIXTURE_TRIP,
  FixtureFootage,
  SECOND_TRIP,
} from "@tape-deck/media/testing";
import {
  Context,
  DateTime,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Match,
  Option,
  Path,
  Ref,
  Schema,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";

import { TapeDeckConfig } from "../src/config.js";
import { FOOTAGE_ANSWER, Footage } from "../src/footage/footage.js";
import { JobQueue } from "../src/jobs/job-queue.js";
import { CoreServices } from "../src/services.js";

class Spawned extends Context.Service<
  Spawned,
  { readonly programs: Ref.Ref<readonly string[]> }
>()("test/Spawned") {}

const CountingSpawner = Layer.effect(
  ChildProcessSpawner.ChildProcessSpawner,
  Effect.gen(function* countingSpawner() {
    const real = yield* ChildProcessSpawner.ChildProcessSpawner;
    const { programs } = yield* Spawned;

    return ChildProcessSpawner.make((command) =>
      Effect.andThen(
        Ref.update(programs, (all) => [
          ...all,
          ChildProcess.isStandardCommand(command) ? command.command : "pipe",
        ]),
        real.spawn(command)
      )
    );
  })
);

const SpawnedLayer = Layer.effect(
  Spawned,
  Ref.make<readonly string[]>([]).pipe(Effect.map((programs) => ({ programs })))
);

const environment = (footage: "fixture" | "unset" | "empty") =>
  Layer.unwrap(
    Effect.gen(function* makeEnvironment() {
      const fs = yield* FileSystem.FileSystem;
      const { root } = yield* FixtureFootage;
      const dataDir = yield* fs.makeTempDirectoryScoped();
      const empty = yield* fs.makeTempDirectoryScoped();

      const footageDir = Match.value(footage).pipe(
        Match.when("fixture", () => Option.some(root)),
        Match.when("empty", () => Option.some(empty)),
        Match.when("unset", () => Option.none<string>()),
        Match.exhaustive
      );

      return CoreServices.pipe(
        Layer.provideMerge(
          TapeDeckConfig.configLayer({
            assetsDir: Option.none(),
            dataDir,
            footageDir,
            host: "127.0.0.1",
            port: 5177,
          })
        )
      );
    })
  ).pipe(
    Layer.provideMerge(CountingSpawner),
    Layer.provideMerge(SpawnedLayer),
    Layer.provideMerge(FixtureFootage.layer),
    Layer.provideMerge(NodeServices.layer)
  );

const hungEnvironment = (count: Ref.Ref<number>) =>
  Layer.unwrap(
    Effect.gen(function* makeHungEnvironment() {
      const real = yield* FileSystem.FileSystem;
      const { root } = yield* FixtureFootage;
      const dataDir = yield* real.makeTempDirectoryScoped();

      const hung = FileSystem.FileSystem.of({
        ...real,
        readDirectory: (target, options) =>
          target === root
            ? Effect.andThen(
                Ref.update(count, (n) => n + 1),
                Effect.never
              )
            : real.readDirectory(target, options),
      });

      return CoreServices.pipe(
        Layer.provideMerge(
          TapeDeckConfig.configLayer({
            assetsDir: Option.none(),
            dataDir,
            footageDir: Option.some(root),
            host: "127.0.0.1",
            port: 5177,
          })
        ),
        Layer.provide(Layer.succeed(FileSystem.FileSystem, hung))
      );
    })
  ).pipe(
    Layer.provideMerge(FixtureFootage.layer),
    Layer.provideMerge(NodeServices.layer)
  );

const trip = TripId.make(FIXTURE_TRIP);

const probes = Effect.gen(function* countProbes() {
  const { programs } = yield* Spawned;

  return (yield* Ref.get(programs)).filter((program) => program === "ffprobe")
    .length;
});

const takenMs = (clips: readonly ClipSummaryValue[]) =>
  new Map(
    clips.map((clip) => [clip.file, DateTime.toEpochMillis(clip.takenAt)])
  );

describe("Footage", () => {
  it.effect("lists the trip folders and remembers which were indexed", () =>
    Effect.gen(function* listsTrips() {
      const footage = yield* Footage;

      expect(yield* footage.listTrips).toEqual([
        { id: FIXTURE_TRIP, indexed: false },
        { id: SECOND_TRIP, indexed: false },
      ]);

      yield* footage.listClips(trip);

      expect((yield* footage.listTrips).map((entry) => entry.indexed)).toEqual([
        true,
        false,
      ]);
    }).pipe(Effect.scoped, Effect.provide(environment("fixture")))
  );

  it.effect(
    "lists every clip oldest first and probes each file only once",
    () =>
      Effect.gen(function* listsClips() {
        const footage = yield* Footage;
        const first = yield* footage.listClips(trip);
        const afterFirst = yield* probes;
        const second = yield* footage.listClips(trip);

        expect(first.unreadable).toEqual([]);
        expect(first.clips.map((clip) => clip.file)).toEqual([
          "DJI_0012.MP4",
          "DJI_0013.MP4",
          "IMG_0001.MOV",
          "DJI_0703.MP4",
          "DJI_20260114203205_0002_D.MP4",
          "DJI_20260114203350_0003_D.MP4",
          "DJI_20260115170814_0004_D.MP4",
        ]);
        expect(
          first.clips
            .filter((clip) => clip.orientation === "portrait")
            .map((clip) => clip.file)
        ).toEqual(["DJI_20260114203350_0003_D.MP4"]);
        expect(first.clips.every((clip) => clip.preview === "none")).toBe(true);
        expect(afterFirst).toBe(7);
        expect(yield* probes).toBe(afterFirst);
        expect(second.clips.map((clip) => clip.id)).toEqual(
          first.clips.map((clip) => clip.id)
        );
      }).pipe(Effect.scoped, Effect.provide(environment("fixture")))
  );

  it.effect("probes again only the file that changed", () =>
    Effect.gen(function* reprobesChanged() {
      const footage = yield* Footage;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { trip: folder } = yield* FixtureFootage;

      yield* footage.listClips(trip);
      const before = yield* probes;
      yield* fs.utimes(
        path.join(folder, "DJI_0703.MP4"),
        2_000_000_000,
        2_000_000_000
      );
      yield* footage.listClips(trip);

      expect((yield* probes) - before).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(environment("fixture")))
  );

  it.effect(
    "probes everything again when the cached index has an older format",
    () =>
      Effect.gen(function* reprobesOldIndex() {
        const footage = yield* Footage;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { dataDir } = yield* TapeDeckConfig;

        const indexFile = path.join(
          dataDir,
          "cache",
          "trips",
          `${FIXTURE_TRIP}.json`
        );

        yield* footage.listClips(trip);
        const before = yield* probes;
        const text = yield* fs.readFileString(indexFile);

        yield* fs.writeFileString(
          indexFile,
          text.replace(/"version":\d+/u, '"version":1')
        );
        yield* footage.listClips(trip);

        expect((yield* probes) - before).toBe(7);
      }).pipe(Effect.scoped, Effect.provide(environment("fixture")))
  );

  it.effect.prop(
    "a clock shift moves every clip of that camera by the shift, and no other clip",
    {
      shiftMs: Schema.Int.check(
        Schema.isBetween({ maximum: 172_800_000, minimum: -172_800_000 })
      ),
    },
    ({ shiftMs }) =>
      Effect.gen(function* shiftsOneCamera() {
        const footage = yield* Footage;
        const before = yield* footage.listClips(trip);

        const clock = yield* footage.setClockFix(
          trip,
          "pocket-3",
          ClockShift.make({ shiftUs: shiftMs * 1000 })
        );

        const after = takenMs((yield* footage.listClips(trip)).clips);

        expect(clock.fixes).toEqual([
          {
            camera: "pocket-3",
            fix: ClockShift.make({ shiftUs: shiftMs * 1000 }),
          },
        ]);

        for (const clip of before.clips) {
          const moved =
            DateTime.toEpochMillis(clip.takenAt) +
            (clip.camera === "pocket-3" ? shiftMs : 0);

          expect(after.get(clip.file)).toBe(moved);
        }
      }).pipe(Effect.scoped, Effect.provide(environment("fixture"))),
    { arbitrary: { runs: 4 } }
  );

  it.effect(
    "a real start moves the camera's first clip there and keeps the gaps",
    () =>
      Effect.gen(function* setsRealStart() {
        const footage = yield* Footage;
        const realStart = DateTime.makeUnsafe("2026-01-20T09:00:00Z");

        yield* footage.setClockFix(
          trip,
          "action-2",
          ClockRealStart.make({ realStart })
        );
        const fixed = takenMs((yield* footage.listClips(trip)).clips);

        expect(fixed.get("DJI_0012.MP4")).toBe(
          DateTime.toEpochMillis(realStart)
        );
        expect(fixed.get("DJI_0013.MP4")).toBe(
          DateTime.toEpochMillis(realStart) + 5 * 60 * 1000
        );

        const cleared = yield* footage.setClockFix(
          trip,
          "action-2",
          ClockClear.make({})
        );

        const restored = takenMs((yield* footage.listClips(trip)).clips);

        expect(cleared.fixes).toEqual([]);
        expect(restored.get("DJI_0012.MP4")).toBe(
          DateTime.toEpochMillis(DateTime.makeUnsafe("2000-01-06T10:00:00Z"))
        );
      }).pipe(Effect.scoped, Effect.provide(environment("fixture")))
  );

  it.effect("makes thumbnails in the background and on demand", () =>
    Effect.gen(function* makesThumbnails() {
      const footage = yield* Footage;
      const jobs = yield* JobQueue;
      const clipId = clipIdOf(FIXTURE_TRIP, "DJI_20260114203350_0003_D.MP4");

      const direct = yield* footage.thumbnails(clipId);

      expect(direct.thumbnails).toEqual([
        `/media/clips/${FIXTURE_TRIP}/DJI_20260114203350_0003_D.MP4/thumb-15.jpg`,
        `/media/clips/${FIXTURE_TRIP}/DJI_20260114203350_0003_D.MP4/thumb-50.jpg`,
        `/media/clips/${FIXTURE_TRIP}/DJI_20260114203350_0003_D.MP4/thumb-85.jpg`,
      ]);

      yield* footage.listClips(trip);
      yield* jobs.active("thumbnails", FIXTURE_TRIP).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.void,
            onSome: (job) => jobs.await(job.id),
          })
        )
      );

      const listed = yield* footage.listClips(trip);

      expect(listed.clips.every((clip) => clip.thumbnails.length === 3)).toBe(
        true
      );
    }).pipe(Effect.scoped, Effect.provide(environment("fixture")))
  );

  it.effect(
    "prepares a preview once and keeps serving it when the footage folder is gone",
    () =>
      Effect.gen(function* preparesOffline() {
        const footage = yield* Footage;
        const jobs = yield* JobQueue;
        const fs = yield* FileSystem.FileSystem;
        const { root } = yield* FixtureFootage;
        const clipId = clipIdOf(FIXTURE_TRIP, "DJI_20260114203205_0002_D.MP4");

        const started = yield* footage.prepare(clipId);

        expect(started.preview).toBe("preparing");
        const job = yield* Effect.fromOption(Option.fromNullishOr(started.job));

        expect((yield* jobs.await(job.id)).state).toBe("done");

        yield* fs.rename(root, `${root}-renamed`);

        const tripsFailure = yield* Effect.flip(footage.listTrips);
        const clipsFailure = yield* Effect.flip(footage.listClips(trip));
        const ready = yield* footage.prepare(clipId);

        yield* fs.rename(`${root}-renamed`, root);

        expect(tripsFailure._tag).toBe("FootageUnavailable");
        expect(tripsFailure.message).toContain("Fix:");
        expect(clipsFailure._tag).toBe("FootageUnavailable");
        expect(ready).toEqual({
          clipId,
          preview: "ready",
          previewUrl: `/media/clips/${FIXTURE_TRIP}/DJI_20260114203205_0002_D.MP4/preview.mp4`,
        });
      }).pipe(Effect.scoped, Effect.provide(environment("fixture")))
  );

  it.effect(
    "answers FootageUnavailable when the folder is unset or an empty mount point",
    () =>
      Effect.gen(function* unsetFolder() {
        const unset = yield* Effect.flip(
          Footage.use((footage) => footage.listTrips).pipe(
            Effect.provide(environment("unset"))
          )
        );

        const empty = yield* Effect.flip(
          Footage.use((footage) => footage.listTrips).pipe(
            Effect.provide(environment("empty"))
          )
        );

        expect(unset._tag).toBe("FootageUnavailable");
        expect(unset.message).toContain("TAPEDECK_FOOTAGE_DIR");
        expect(empty._tag).toBe("FootageUnavailable");
        expect(empty.message).toContain("not mounted");
      }).pipe(Effect.scoped)
  );

  it.effect(
    "answers FootageUnavailable when the share hangs, and never stacks a second read behind the hung one",
    () =>
      Effect.gen(function* hungShare() {
        const count = yield* Ref.make(0);
        const services = yield* Layer.build(hungEnvironment(count));
        const footage = Context.get(services, Footage);

        const first = yield* Effect.forkChild(Effect.flip(footage.listTrips));

        const second = yield* Effect.forkChild(
          Effect.flip(footage.listClips(trip))
        );

        yield* TestClock.adjust(FOOTAGE_ANSWER);

        const failures = [yield* Fiber.join(first), yield* Fiber.join(second)];

        const third = yield* Effect.forkChild(Effect.flip(footage.listTrips));

        yield* TestClock.adjust(FOOTAGE_ANSWER);
        failures.push(yield* Fiber.join(third));

        for (const failure of failures) {
          expect(failure._tag).toBe("FootageUnavailable");
          expect(failure.message).toContain("did not answer within");
          expect(failure.message).toContain("Fix:");
        }

        expect(yield* Ref.get(count)).toBe(1);
      }).pipe(Effect.scoped)
  );

  it.effect("names a trip that does not exist", () =>
    Effect.gen(function* missingTrip() {
      const footage = yield* Footage;

      const failure = yield* Effect.flip(
        footage.listClips(TripId.make("Narnia"))
      );

      expect(failure._tag).toBe("TripNotFound");
      expect(failure.message).toContain("listTrips");
    }).pipe(Effect.scoped, Effect.provide(environment("fixture")))
  );
});
