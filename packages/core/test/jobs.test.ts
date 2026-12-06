import { describe, expect, it } from "@effect/vitest";
import { JobId, JobProgress } from "@tape-deck/domain";
import type { JobValue } from "@tape-deck/domain";
import { preparePreview } from "@tape-deck/media";
import { makeFakeSpawner } from "@tape-deck/media/testing";
import type { FakeLine, FakeProcess } from "@tape-deck/media/testing";
import {
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  Ref,
  Schema,
  Stream,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";

import { Events } from "../src/events/events.js";
import { JobQueue } from "../src/jobs/job-queue.js";

const Queues = JobQueue.layer.pipe(Layer.provideMerge(Events.layer));

const progressLines = (steps: number, totalUs: number): readonly FakeLine[] =>
  Array.from({ length: steps }, (_, index) => [
    {
      after: Duration.seconds(1),
      line: `out_time_us=${((index + 1) * totalUs) / steps}`,
    },
    { line: index + 1 === steps ? "progress=end" : "progress=continue" },
  ]).flat();

const ffmpegWork = (process: FakeProcess) =>
  Effect.gen(function* makeWork() {
    const fake = yield* makeFakeSpawner(() => process);

    return {
      fake,
      work: (report: (fraction: number) => Effect.Effect<void>) =>
        preparePreview(
          {
            durationUs: 4_000_000,
            input: "/footage/trip/clip.MP4",
            mode: "encode",
            output: "/cache/clip/preview.part.mp4",
            rotation: 0,
          },
          ["libx264"],
          report
        ).pipe(
          Effect.asVoid,
          Effect.provideService(
            ChildProcessSpawner.ChildProcessSpawner,
            fake.spawner
          )
        ),
    };
  });

const watch = Effect.gen(function* watchJobs() {
  const events = yield* Events;
  const stream = yield* events.subscribe;
  const seen = yield* Ref.make<readonly JobValue[]>([]);

  yield* stream.pipe(
    Stream.filter(Schema.is(JobProgress)),
    Stream.runForEach((event) =>
      Ref.update(seen, (all) => [...all, event.job])
    ),
    Effect.forkScoped
  );

  return seen;
});

const untilState = (
  seen: Ref.Ref<readonly JobValue[]>,
  state: JobValue["state"]
) =>
  Ref.get(seen).pipe(
    Effect.flatMap((all) =>
      all.some((job) => job.state === state)
        ? Effect.void
        : Effect.fail("waiting" as const)
    ),
    Effect.eventually
  );

describe("JobQueue", () => {
  it.effect("publishes queued, running, rising progress and done", () =>
    Effect.gen(function* publishesProgress() {
      const jobs = yield* JobQueue;
      const seen = yield* watch;

      const { work } = yield* ffmpegWork({
        stdout: progressLines(4, 4_000_000),
      });

      const job = yield* jobs.submit("prepare", "trip/clip.MP4", work);
      const waiter = yield* Effect.forkChild(jobs.await(job.id));

      yield* TestClock.adjust("5 seconds");

      const finished = yield* Fiber.join(waiter);

      const history = (yield* Ref.get(seen)).filter(
        (entry) => entry.id === job.id
      );

      const progress = history.map((entry) => entry.progress);

      expect(finished.state).toBe("done");
      expect(history.map((entry) => entry.state)).toEqual([
        "queued",
        "running",
        "running",
        "running",
        "running",
        "running",
        "done",
      ]);
      expect(progress).toEqual(
        progress.toSorted((left, right) => left - right)
      );
      expect(progress.slice(2, 6)).toEqual([0.25, 0.5, 0.75, 1]);
    }).pipe(Effect.scoped, Effect.provide(Queues))
  );

  it.effect(
    "cancel stops the running ffmpeg and never starts the queued one",
    () =>
      Effect.gen(function* cancelKills() {
        const jobs = yield* JobQueue;
        const seen = yield* watch;

        const { fake, work } = yield* ffmpegWork({
          runsUntilKilled: true,
          stdout: progressLines(2, 1_000_000).slice(0, 2),
        });

        const running = yield* jobs.submit("prepare", "trip/a.MP4", work);
        const queued = yield* jobs.submit("prepare", "trip/b.MP4", work);

        yield* untilState(seen, "running");
        yield* TestClock.adjust("1 second");

        const cancelledQueued = yield* jobs.cancel(queued.id);
        const cancelledRunning = yield* jobs.cancel(running.id);
        const records = yield* fake.records;

        expect(cancelledQueued.state).toBe("cancelled");
        expect(cancelledRunning.state).toBe("cancelled");
        expect(cancelledRunning.progress).toBe(0.125);
        expect(records).toHaveLength(1);
        expect(
          records.map(({ finished, released }) => ({ finished, released }))
        ).toEqual([{ finished: false, released: true }]);
        expect((yield* jobs.get(running.id)).state).toBe("cancelled");
      }).pipe(Effect.scoped, Effect.provide(Queues))
  );

  it.effect("names the failure of a job that fails", () =>
    Effect.gen(function* namesFailure() {
      const jobs = yield* JobQueue;

      const { work } = yield* ffmpegWork({
        exitCode: 1,
        stderr: "Invalid data found when processing input",
      });

      const job = yield* jobs.submit("prepare", "trip/broken.MP4", work);
      const finished = yield* jobs.await(job.id);

      expect(finished.state).toBe("failed");
      expect(finished.message).toContain("Invalid data found");
      expect(finished.message).toContain("Fix:");
    }).pipe(Effect.scoped, Effect.provide(Queues))
  );

  it.effect("answers JobNotFound with a fix for an unknown job", () =>
    Effect.gen(function* unknownJob() {
      const jobs = yield* JobQueue;
      const failure = yield* Effect.flip(jobs.get(JobId.make("job-999")));

      expect(failure._tag).toBe("JobNotFound");
      expect(failure.message).toContain("Fix:");
    }).pipe(Effect.scoped, Effect.provide(Queues))
  );

  it.effect.prop(
    "runs one job of a kind at a time, finishes each once and reuses an active job",
    {
      plan: Schema.Array(
        Schema.Struct({
          kind: Schema.Literals(["prepare", "thumbnails"]),
          subject: Schema.Literals(["a", "b", "c"]),
        })
      ).check(Schema.isMaxLength(12)),
    },
    ({ plan }) =>
      Effect.gen(function* oneAtATime() {
        const jobs = yield* JobQueue;
        const running = yield* Ref.make({ prepare: 0, thumbnails: 0 });
        const peak = yield* Ref.make({ prepare: 0, thumbnails: 0 });
        const gate = yield* Deferred.make<true>();

        const submitted = yield* Effect.forEach(
          plan,
          ({ kind, subject }) =>
            jobs.submit(kind, subject, () =>
              Effect.gen(function* countRunning() {
                const now = yield* Ref.updateAndGet(running, (all) => ({
                  ...all,
                  [kind]: all[kind] + 1,
                }));

                yield* Ref.update(peak, (all) => ({
                  ...all,
                  [kind]: Math.max(all[kind], now[kind]),
                }));
                yield* Deferred.await(gate);
                yield* Ref.update(running, (all) => ({
                  ...all,
                  [kind]: all[kind] - 1,
                }));
              })
            ),
          { concurrency: 1 }
        );

        yield* Deferred.succeed(gate, true);

        const finished = yield* Effect.forEach(
          submitted,
          (job) => jobs.await(job.id),
          { concurrency: "unbounded" }
        );

        const distinct = new Set(
          plan.map(({ kind, subject }) => `${kind}/${subject}`)
        );

        expect([...new Set(submitted.map((job) => job.id))].toSorted()).toEqual(
          Array.from(
            { length: distinct.size },
            (_, index) => `job-${index + 1}`
          ).toSorted()
        );
        expect(finished.every((job) => job.state === "done")).toBe(true);
        expect((yield* Ref.get(peak)).prepare).toBeLessThanOrEqual(1);
        expect((yield* Ref.get(peak)).thumbnails).toBeLessThanOrEqual(1);
      }).pipe(Effect.scoped, Effect.provide(Queues)),
    { arbitrary: { runs: 25 } }
  );
});
