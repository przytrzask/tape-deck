import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { ProjectId, createProject, toggleEffect } from "@tape-deck/domain";
import { Effect, Exit, FileSystem, Layer, Option, Result, Scope } from "effect";
import { TestClock } from "effect/testing";

import { AgentEdits } from "../src/agents/agent-edits.js";
import { Caller, agentCaller, sessionLabel } from "../src/agents/caller.js";
import { TapeDeckConfig } from "../src/config.js";
import { Events } from "../src/events/events.js";
import { ProjectStore } from "../src/projects/project-store.js";
import { Versions } from "../src/projects/versions.js";

const IDLE = "30 minutes";

const versionsLayer = Versions.layerWith({
  idleAfter: IDLE,
  sweepEvery: "1 minute",
}).pipe(
  Layer.provideMerge(ProjectStore.layer),
  Layer.provideMerge(AgentEdits.layer),
  Layer.provideMerge(Events.layer)
);

const config = Layer.unwrap(
  Effect.gen(function* makeConfig() {
    const fs = yield* FileSystem.FileSystem;
    const dataDir = yield* fs.makeTempDirectoryScoped();

    return TapeDeckConfig.configLayer({
      assetsDir: Option.none(),
      dataDir,
      footageDir: Option.none(),
      host: "127.0.0.1",
      port: 5177,
    });
  })
);

const host = versionsLayer.pipe(
  Layer.provideMerge(config),
  Layer.provideMerge(NodeServices.layer)
);

const laax = ProjectId.make("laax");

const bcn = ProjectId.make("bcn");

const agent = agentCaller(
  "6f1c2d3e-aaaa-bbbb-cccc-000000000001",
  "claude-code"
);

const other = agentCaller(
  "7a7a7a7a-aaaa-bbbb-cccc-000000000002",
  "claude-code"
);

const toggleAs = (
  caller: typeof agent | undefined,
  projectId: typeof laax,
  effectId: "crt" | "vhs-tape"
) => {
  const edit = ProjectStore.use((store) =>
    store.update(projectId, (project) =>
      Result.succeed(toggleEffect(project, { effectId }))
    )
  );

  return caller === undefined
    ? edit
    : Effect.provideService(edit, Caller, caller);
};

const withProjects = Effect.gen(function* createProjects() {
  const store = yield* ProjectStore;

  yield* store.create(createProject({ id: laax, name: "LAAX" }));
  yield* store.create(createProject({ id: bcn, name: "BCN" }));
});

describe("agent sessions", () => {
  it.effect(
    "closing a session with unsaved edits saves one version per project it edited",
    () =>
      Effect.gen(function* savesOnClose() {
        const versions = yield* Versions;

        yield* withProjects;
        yield* toggleAs(agent, laax, "crt");
        yield* toggleAs(agent, laax, "vhs-tape");
        yield* toggleAs(agent, bcn, "crt");

        const saved = yield* versions.closeSession(agent.session);

        expect(saved.map((version) => version.projectId).toSorted()).toEqual([
          "bcn",
          "laax",
        ]);
        expect(saved.map((version) => version.label)).toEqual([
          sessionLabel(agent),
          sessionLabel(agent),
        ]);

        const listed = yield* versions.list(laax);

        expect(listed).toHaveLength(1);
        expect(listed[0]?.revision).toBe(2);
        expect(listed[0]?.label).toBe("agent: claude-code session 6f1c2d3e");
        expect(yield* versions.closeSession(agent.session)).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(host))
  );

  it.effect("closing a session with no edits saves nothing", () =>
    Effect.gen(function* savesNothing() {
      const versions = yield* Versions;
      const agentEdits = yield* AgentEdits;

      yield* withProjects;
      yield* agentEdits.touch(agent);
      yield* toggleAs(undefined, laax, "crt");

      expect(yield* versions.closeSession(agent.session)).toEqual([]);
      expect(yield* versions.closeSession("never-seen")).toEqual([]);
      expect(yield* versions.list(laax)).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(host))
  );

  it.effect(
    "a version saved after the agent's last edit leaves nothing to save on close",
    () =>
      Effect.gen(function* savedByAgent() {
        const versions = yield* Versions;

        yield* withProjects;
        yield* toggleAs(agent, laax, "crt");
        yield* toggleAs(other, laax, "vhs-tape");
        yield* versions.save(laax, "agent: first cut");

        expect(yield* versions.closeSession(agent.session)).toEqual([]);
        expect(yield* versions.closeSession(other.session)).toEqual([]);
        expect(
          (yield* versions.list(laax)).map((version) => version.label)
        ).toEqual(["agent: first cut"]);
      }).pipe(Effect.scoped, Effect.provide(host))
  );

  it.effect("a session idle for 30 minutes is closed and its edits saved", () =>
    Effect.gen(function* closesIdle() {
      const versions = yield* Versions;

      yield* withProjects;
      yield* toggleAs(agent, laax, "crt");
      yield* TestClock.adjust("29 minutes");

      expect(yield* versions.list(laax)).toEqual([]);

      yield* TestClock.adjust("2 minutes");

      const listed = yield* versions.list(laax).pipe(
        Effect.tap(() => TestClock.withLive(Effect.sleep("10 millis"))),
        Effect.repeat({
          times: 50,
          until: (found) => found.length > 0,
        })
      );

      expect(listed.map((version) => version.label)).toEqual([
        sessionLabel(agent),
      ]);
    }).pipe(Effect.scoped, Effect.provide(host))
  );

  it.effect(
    "shutting the host down saves the edits of sessions still open",
    () =>
      Effect.gen(function* savesOnShutdown() {
        const scope = yield* Scope.make();
        const fs = yield* FileSystem.FileSystem;
        const dataDir = yield* fs.makeTempDirectoryScoped();

        const shared = TapeDeckConfig.configLayer({
          assetsDir: Option.none(),
          dataDir,
          footageDir: Option.none(),
          host: "127.0.0.1",
          port: 5177,
        });

        const running = yield* Layer.buildWithScope(
          versionsLayer.pipe(Layer.provideMerge(shared)),
          scope
        );

        yield* Effect.provideContext(
          Effect.gen(function* editAsAgent() {
            yield* withProjects;
            yield* toggleAs(agent, bcn, "crt");
          }),
          running
        );

        yield* Scope.close(scope, Exit.void);

        const after = yield* Effect.scoped(
          Effect.gen(function* readAfterRestart() {
            const restarted = yield* Versions;

            return yield* restarted.list(bcn);
          }).pipe(Effect.provide(versionsLayer.pipe(Layer.provide(shared))))
        );

        expect(after.map((version) => version.label)).toEqual([
          sessionLabel(agent),
        ]);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  );
});
