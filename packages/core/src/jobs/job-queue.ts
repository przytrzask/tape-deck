import { JobId, JobNotFound, JobProgress } from "@tape-deck/domain";
import type {
  JobIdValue,
  JobKindValue,
  JobStateValue,
  JobValue,
} from "@tape-deck/domain";
import {
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Layer,
  Option,
  Queue,
  Ref,
  SynchronizedRef,
} from "effect";

import { Events } from "../events/events.js";

export interface JobError {
  readonly message: string;
}

export type JobReport = (
  fraction: number,
  note?: string
) => Effect.Effect<void>;

export type JobWork = (report: JobReport) => Effect.Effect<void, JobError>;

interface Entry {
  readonly cancel: Deferred.Deferred<true>;
  readonly finished: Deferred.Deferred<JobValue>;
  readonly job: JobValue;
  readonly order: number;
  readonly work: JobWork;
}

interface Created {
  readonly fresh: boolean;
  readonly job: JobValue;
}

const KINDS: readonly JobKindValue[] = [
  "prepare",
  "thumbnails",
  "overlay",
  "music",
  "export",
];

const KEEP_FINISHED = 200;

const isActive = (state: JobStateValue) =>
  state === "queued" || state === "running";

const notFound = (jobId: string) =>
  new JobNotFound({
    jobId,
    message: `There is no job ${jobId}. Jobs live in memory, so a restart forgets them. Fix: start the work again, for example with prepareClip.`,
  });

export class JobQueue extends Context.Service<
  JobQueue,
  {
    readonly active: (
      kind: JobKindValue,
      subject: string
    ) => Effect.Effect<Option.Option<JobValue>>;
    readonly await: (jobId: JobIdValue) => Effect.Effect<JobValue, JobNotFound>;
    readonly cancel: (
      jobId: JobIdValue
    ) => Effect.Effect<JobValue, JobNotFound>;
    readonly get: (jobId: JobIdValue) => Effect.Effect<JobValue, JobNotFound>;
    readonly submit: (
      kind: JobKindValue,
      subject: string,
      work: JobWork
    ) => Effect.Effect<JobValue>;
  }
>()("@tape-deck/core/JobQueue") {
  static readonly layer = Layer.effect(
    JobQueue,
    Effect.gen(function* makeJobQueue() {
      const events = yield* Events;
      const entries = yield* SynchronizedRef.make(new Map<JobIdValue, Entry>());
      const counter = yield* Ref.make(0);

      const queues = new Map(
        yield* Effect.forEach(
          KINDS,
          (kind) =>
            Queue.unbounded<JobIdValue>().pipe(
              Effect.map((queue) => [kind, queue] as const)
            ),
          { concurrency: 1 }
        )
      );

      const lookup = (jobId: JobIdValue) =>
        SynchronizedRef.get(entries).pipe(
          Effect.flatMap((all) =>
            Effect.fromOption(Option.fromNullishOr(all.get(jobId)))
          ),
          Effect.mapError(() => notFound(jobId))
        );

      const change = (jobId: JobIdValue, update: (job: JobValue) => JobValue) =>
        SynchronizedRef.modify(entries, (all) => {
          const entry = all.get(jobId);

          if (entry === undefined) {
            return [Option.none<JobValue>(), all];
          }

          const job = update(entry.job);
          const updated = new Map(all).set(jobId, { ...entry, job });

          return [Option.some(job), updated];
        }).pipe(
          Effect.tap((job) =>
            Option.match(job, {
              onNone: () => Effect.void,
              onSome: (value) =>
                events.publish(JobProgress.make({ job: value })),
            })
          )
        );

      const prune = SynchronizedRef.update(entries, (all) => {
        const finished = [...all.values()]
          .filter((entry) => !isActive(entry.job.state))
          .toSorted((left, right) => left.order - right.order);

        const extra = finished.length - KEEP_FINISHED;

        if (extra <= 0) {
          return all;
        }

        const kept = new Map(all);

        for (const entry of finished.slice(0, extra)) {
          kept.delete(entry.job.id);
        }

        return kept;
      });

      const finish = (entry: Entry, next: (job: JobValue) => JobValue) =>
        change(entry.job.id, next).pipe(
          Effect.flatMap((job) =>
            Deferred.succeed(
              entry.finished,
              Option.getOrElse(job, () => entry.job)
            )
          ),
          Effect.andThen(prune)
        );

      const run = (entry: Entry) =>
        Effect.gen(function* runJob() {
          const started = yield* change(entry.job.id, (job) =>
            job.state === "queued" ? { ...job, state: "running" } : job
          );

          if (Option.isNone(started) || started.value.state !== "running") {
            return;
          }

          const report: JobReport = (fraction, note) =>
            change(entry.job.id, (job) => {
              if (job.state !== "running") {
                return job;
              }

              const next: JobValue = {
                id: job.id,
                kind: job.kind,
                progress: Math.min(1, Math.max(job.progress, fraction)),
                state: job.state,
                subject: job.subject,
              };

              return note === undefined ? next : { ...next, message: note };
            }).pipe(Effect.asVoid);

          const outcome = yield* Effect.raceFirst(
            Effect.exit(entry.work(report)),
            Deferred.await(entry.cancel).pipe(Effect.as("cancelled" as const))
          );

          if (outcome === "cancelled") {
            yield* finish(entry, (job) => ({ ...job, state: "cancelled" }));

            return;
          }

          yield* Exit.match(outcome, {
            onFailure: (cause) =>
              finish(entry, (job) => ({
                ...job,
                message: Option.match(Cause.findErrorOption(cause), {
                  onNone: () =>
                    "The job stopped unexpectedly. Fix: start it again; if it keeps failing, check the server log.",
                  onSome: (error) => error.message,
                }),
                state: "failed",
              })),
            onSuccess: () =>
              finish(entry, (job) => ({ ...job, progress: 1, state: "done" })),
          });
        });

      yield* Effect.forEach(
        [...queues.values()],
        (queue) =>
          Queue.take(queue).pipe(
            Effect.flatMap(lookup),
            Effect.flatMap(run),
            Effect.ignore,
            Effect.forever,
            Effect.forkScoped
          ),
        { concurrency: 1, discard: true }
      );

      const active = (kind: JobKindValue, subject: string) =>
        SynchronizedRef.get(entries).pipe(
          Effect.map((all) =>
            Option.fromNullishOr(
              [...all.values()].find(
                (entry) =>
                  entry.job.kind === kind &&
                  entry.job.subject === subject &&
                  isActive(entry.job.state)
              )?.job
            )
          )
        );

      const submit = (kind: JobKindValue, subject: string, work: JobWork) =>
        Effect.gen(function* submitJob() {
          const cancel = yield* Deferred.make<true>();
          const finished = yield* Deferred.make<JobValue>();

          const created = yield* SynchronizedRef.modifyEffect(
            entries,
            (all): Effect.Effect<readonly [Created, Map<JobIdValue, Entry>]> =>
              Effect.gen(function* createJob() {
                const existing = [...all.values()].find(
                  (entry) =>
                    entry.job.kind === kind &&
                    entry.job.subject === subject &&
                    isActive(entry.job.state)
                );

                if (existing !== undefined) {
                  return [{ fresh: false, job: existing.job }, all];
                }

                const order = yield* Ref.updateAndGet(
                  counter,
                  (value) => value + 1
                );

                const job: JobValue = {
                  id: JobId.make(`job-${order}`),
                  kind,
                  progress: 0,
                  state: "queued",
                  subject,
                };

                return [
                  { fresh: true, job },
                  new Map(all).set(job.id, {
                    cancel,
                    finished,
                    job,
                    order,
                    work,
                  }),
                ] as const;
              })
          );

          if (created.fresh) {
            yield* events.publish(JobProgress.make({ job: created.job }));

            const queue = queues.get(kind);

            if (queue !== undefined) {
              yield* Queue.offer(queue, created.job.id);
            }
          }

          return created.job;
        });

      const cancelJob = (jobId: JobIdValue) =>
        Effect.gen(function* cancelJobEffect() {
          const entry = yield* lookup(jobId);

          if (entry.job.state === "queued") {
            yield* finish(entry, (job) =>
              job.state === "queued" ? { ...job, state: "cancelled" } : job
            );
          }

          if (isActive(entry.job.state)) {
            yield* Deferred.succeed(entry.cancel, true);

            return yield* Deferred.await(entry.finished);
          }

          return (yield* lookup(jobId)).job;
        });

      return JobQueue.of({
        active,
        await: (jobId) =>
          lookup(jobId).pipe(
            Effect.flatMap((entry) => Deferred.await(entry.finished))
          ),
        cancel: cancelJob,
        get: (jobId) => lookup(jobId).pipe(Effect.map((entry) => entry.job)),
        submit,
      });
    })
  );
}
