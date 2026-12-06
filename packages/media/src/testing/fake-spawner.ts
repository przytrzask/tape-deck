import { Deferred, Effect, Redacted, Ref, Sink, Stream } from "effect";
import type { Duration } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

export interface FakeLine {
  readonly after?: Duration.Input;
  readonly line: string;
}

export interface FakeProcess {
  readonly exitCode?: number;
  readonly runsUntilKilled?: boolean;
  readonly stderr?: string;
  readonly stdout?: readonly FakeLine[];
}

export interface SpawnRecord {
  readonly args: readonly string[];
  readonly command: string;
  readonly finished: boolean;
  readonly id: number;
  readonly released: boolean;
}

export interface FakeSpawner {
  readonly records: Effect.Effect<readonly SpawnRecord[]>;
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
}

const words = (command: ChildProcess.Command): readonly string[] =>
  ChildProcess.isStandardCommand(command)
    ? [
        command.command,
        ...command.args.map((word) =>
          Redacted.isRedacted(word) ? Redacted.value(word) : word
        ),
      ]
    : [...words(command.left), "|", ...words(command.right)];

const encoder = new TextEncoder();

export const makeFakeSpawner = (
  respond: (command: string, args: readonly string[]) => FakeProcess
) =>
  Effect.gen(function* buildFakeSpawner() {
    const records = yield* Ref.make<readonly SpawnRecord[]>([]);
    const nextId = yield* Ref.make(0);

    const update = (id: number, change: Partial<SpawnRecord>) =>
      Ref.update(records, (all) =>
        all.map((record) =>
          record.id === id ? { ...record, ...change } : record
        )
      );

    const spawn = (command: ChildProcess.Command) =>
      Effect.gen(function* spawnFake() {
        const [program = "", ...args] = words(command);
        const answer = respond(program, args);
        const id = yield* Ref.getAndUpdate(nextId, (value) => value + 1);
        const killed = yield* Deferred.make<true>();

        yield* Effect.acquireRelease(
          Ref.update(records, (all) => [
            ...all,
            { args, command: program, finished: false, id, released: false },
          ]),
          () => update(id, { released: true })
        );

        const stdout = Stream.fromIterable(answer.stdout ?? []).pipe(
          Stream.mapEffect(({ after, line }) =>
            after === undefined
              ? Effect.succeed(line)
              : Effect.as(Effect.sleep(after), line)
          ),
          Stream.map((line) => encoder.encode(`${line}\n`))
        );

        const stderr = Stream.make(encoder.encode(answer.stderr ?? ""));
        const code = ChildProcessSpawner.ExitCode(answer.exitCode ?? 0);

        const exitCode =
          answer.runsUntilKilled === true
            ? Effect.as(
                Deferred.await(killed),
                ChildProcessSpawner.ExitCode(143)
              )
            : Effect.as(update(id, { finished: true }), code);

        return ChildProcessSpawner.makeHandle({
          all: Stream.merge(stdout, stderr),
          exitCode,
          exitStatus: exitCode.pipe(
            Effect.map((value) => ({ _tag: "Exited" as const, code: value }))
          ),
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          isRunning: Effect.succeed(true),
          kill: () => Deferred.succeed(killed, true).pipe(Effect.asVoid),
          pid: ChildProcessSpawner.ProcessId(1000 + id),
          stderr,
          stdin: Sink.drain,
          stdout,
          unref: Effect.succeed(Effect.void),
        });
      });

    return {
      records: Ref.get(records),
      spawner: ChildProcessSpawner.make(spawn),
    } satisfies FakeSpawner;
  });
