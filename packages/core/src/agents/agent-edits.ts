import { Clock, Context, Effect, Layer, Option, SynchronizedRef } from "effect";

import type { AgentCallerValue } from "./caller.js";

export interface AgentSession {
  readonly caller: AgentCallerValue;
  readonly lastSeenMs: number;
  readonly projects: readonly string[];
}

const withProject = (projects: readonly string[], projectId: string) =>
  projects.includes(projectId) ? projects : [...projects, projectId];

export class AgentEdits extends Context.Service<
  AgentEdits,
  {
    readonly idle: (idleMs: number) => Effect.Effect<readonly string[]>;
    readonly open: Effect.Effect<readonly string[]>;
    readonly record: (
      caller: AgentCallerValue,
      projectId: string
    ) => Effect.Effect<void>;
    readonly saved: (projectId: string) => Effect.Effect<void>;
    readonly take: (
      session: string
    ) => Effect.Effect<Option.Option<AgentSession>>;
    readonly touch: (caller: AgentCallerValue) => Effect.Effect<void>;
  }
>()("@tape-deck/core/AgentEdits") {
  static readonly layer = Layer.effect(
    AgentEdits,
    Effect.gen(function* makeAgentEdits() {
      const sessions = yield* SynchronizedRef.make(
        new Map<string, AgentSession>()
      );

      const upsert = (
        caller: AgentCallerValue,
        projects: (before: readonly string[]) => readonly string[]
      ) =>
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((now) =>
            SynchronizedRef.update(sessions, (all) => {
              const before = all.get(caller.session);

              return new Map(all).set(caller.session, {
                caller,
                lastSeenMs: now,
                projects: projects(before?.projects ?? []),
              });
            })
          )
        );

      const record = (caller: AgentCallerValue, projectId: string) =>
        upsert(caller, (projects) => withProject(projects, projectId));

      const touch = (caller: AgentCallerValue) =>
        upsert(caller, (projects) => projects);

      const saved = (projectId: string) =>
        SynchronizedRef.update(
          sessions,
          (all) =>
            new Map(
              [...all].map(([key, session]) => [
                key,
                {
                  ...session,
                  projects: session.projects.filter((id) => id !== projectId),
                },
              ])
            )
        );

      const take = (session: string) =>
        SynchronizedRef.modify(sessions, (all) => {
          const found = all.get(session);

          if (found === undefined) {
            return [Option.none<AgentSession>(), all];
          }

          const rest = new Map(all);
          rest.delete(session);

          return [Option.some(found), rest];
        });

      const idle = (idleMs: number) =>
        Effect.zipWith(
          Clock.currentTimeMillis,
          SynchronizedRef.get(sessions),
          (now, all) =>
            [...all.values()].flatMap((session) =>
              now - session.lastSeenMs >= idleMs ? [session.caller.session] : []
            )
        );

      const open = Effect.map(SynchronizedRef.get(sessions), (all) => [
        ...all.keys(),
      ]);

      return AgentEdits.of({ idle, open, record, saved, take, touch });
    })
  );
}
