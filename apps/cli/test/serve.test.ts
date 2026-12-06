import { NodeHttpServer, NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { toRpcGroup } from "@tape-deck/capability/rpc-group";
import { TapeDeckConfig } from "@tape-deck/core";
import { Micros, ProjectId, Revision, clipIdOf } from "@tape-deck/domain";
import { contracts } from "@tape-deck/domain/contracts";
import { FIXTURE_TRIP, FixtureFootage } from "@tape-deck/media/testing";
import {
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
  Stream,
} from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpRouter,
  HttpServer,
} from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { RpcClient, RpcSerialization } from "effect/rpc";

import {
  EVENTS_PATH,
  MCP_PATH,
  RPC_PATH,
  appRoutes,
  capabilities,
  hostServices,
  http,
  serverLayer,
  stillContent,
} from "../src/surfaces.js";

const project = {
  id: "laax-test",
  name: "LAAX test",
  revision: 3,
  schemaVersion: 1,
};

const PREPARED = "clips/OLD/clip.MP4/preview.mp4";

const EXPORTED = "laax-test-v2.mp4";

const Fixture = Layer.effect(
  TapeDeckConfig,
  Effect.gen(function* makeFixture() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const footage = yield* FixtureFootage;
    const dataDir = yield* fs.makeTempDirectoryScoped();
    const projectDir = path.join(dataDir, "projects", project.id);
    const prepared = path.join(dataDir, "cache", "media", PREPARED);
    yield* fs.makeDirectory(projectDir, { recursive: true });
    yield* fs.writeFileString(
      path.join(projectDir, "project.json"),
      JSON.stringify(project)
    );
    const exported = path.join(projectDir, "exports", EXPORTED);

    yield* fs.makeDirectory(path.dirname(exported), { recursive: true });
    yield* fs.writeFile(
      exported,
      Uint8Array.from({ length: 500 }, (_, index) => (index * 7) % 256)
    );
    yield* fs.writeFileString(path.join(projectDir, "notes.json"), "{}");
    yield* fs.makeDirectory(path.dirname(prepared), { recursive: true });
    yield* fs.writeFile(
      prepared,
      Uint8Array.from({ length: 1000 }, (_, index) => index % 256)
    );

    return TapeDeckConfig.of({
      assetsDir: Option.none(),
      dataDir,
      footageDir: Option.some(footage.root),
      host: "127.0.0.1",
      port: 0,
    });
  })
).pipe(Layer.provide(FixtureFootage.layer));

const WebRoot = Effect.gen(function* makeWebRoot() {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped();
  yield* fs.writeFileString(
    path.join(root, "index.html"),
    "<!doctype html><title>Tape Deck</title><div id=app></div>"
  );

  return root;
});

const AppLayer = Layer.unwrap(
  WebRoot.pipe(
    Effect.map((root) =>
      HttpRouter.serve(appRoutes(root), {
        disableListenLog: true,
        disableLogger: true,
      }).pipe(Layer.provide(hostServices(root)))
    )
  )
).pipe(
  Layer.provideMerge(NodeHttpServer.layerTest),
  Layer.provide(Fixture),
  Layer.provideMerge(NodeServices.layer)
);

const expectedSummary = { id: project.id, name: project.name, revision: 3 };

const JsonRpcResult = Schema.Struct({
  id: Schema.optional(Schema.Finite),
  result: Schema.optional(Schema.Unknown),
});

const ToolsList = Schema.Struct({
  tools: Schema.Array(
    Schema.Struct({
      annotations: Schema.optional(
        Schema.Struct({ readOnlyHint: Schema.optional(Schema.Boolean) })
      ),
      name: Schema.String,
    })
  ),
});

const decodeMcpBody = (body: string) => {
  const payload = body
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice("data:".length).trim())
    .at(-1);

  return Schema.decodeEffect(Schema.fromJsonString(JsonRpcResult))(
    payload ?? body
  );
};

interface McpMessage {
  readonly id?: number;
  readonly jsonrpc: "2.0";
  readonly method: string;
  readonly params?: {
    readonly arguments?: Readonly<Record<string, string>>;
    readonly capabilities?: Readonly<Record<string, never>>;
    readonly clientInfo?: { readonly name: string; readonly version: string };
    readonly name?: string;
    readonly protocolVersion?: string;
  };
}

const mcpPost = (message: McpMessage, headers: Record<string, string>) =>
  HttpClientRequest.post(MCP_PATH).pipe(
    HttpClientRequest.setHeaders({
      accept: "application/json, text/event-stream",
      ...headers,
    }),
    HttpClientRequest.bodyJsonUnsafe(message),
    HttpClient.execute
  );

describe("tapedeck serve", () => {
  it.effect("binds the configured host", () =>
    Effect.gen(function* bindsConfiguredHost() {
      const server = yield* HttpServer.HttpServer;

      expect(HttpServer.formatAddress(server.address)).toMatch(
        /^http:\/\/127\.0\.0\.1:\d+$/u
      );
    }).pipe(Effect.provide(serverLayer("127.0.0.1", 0)))
  );

  it.effect("answers listProjects on /api/listProjects", () =>
    Effect.gen(function* answersOverHttpApi() {
      const client = yield* HttpApiClient.make(http.api);
      const projects = yield* client.capabilities.listProjects({ payload: {} });

      expect(projects).toEqual([expectedSummary]);
    }).pipe(Effect.provide(AppLayer))
  );

  it.effect("answers listProjects on /rpc", () =>
    Effect.gen(function* answersOverRpc() {
      const { group } = toRpcGroup(contracts);
      const server = yield* HttpServer.HttpServer;
      const url = `${HttpServer.formatAddress(server.address)}${RPC_PATH}`;

      const client = yield* RpcClient.make(group).pipe(
        Effect.provide(
          RpcClient.layerProtocolHttp({ url }).pipe(
            Layer.provide([RpcSerialization.layerJson, FetchHttpClient.layer])
          )
        )
      );

      expect(yield* client.listProjects({})).toEqual([expectedSummary]);
    }).pipe(Effect.scoped, Effect.provide(AppLayer))
  );

  it.effect("lists and runs listProjects as an MCP tool over HTTP", () =>
    Effect.gen(function* answersOverMcp() {
      const initialized = yield* mcpPost(
        {
          id: 1,
          jsonrpc: "2.0",
          method: "initialize",
          params: {
            capabilities: {},
            clientInfo: { name: "serve-test", version: "0.0.0" },
            protocolVersion: "2025-06-18",
          },
        },
        {}
      );

      expect(initialized.status).toBe(200);
      const session = initialized.headers["mcp-session-id"];

      const headers =
        session === undefined
          ? { "mcp-protocol-version": "2025-06-18" }
          : {
              "mcp-protocol-version": "2025-06-18",
              "mcp-session-id": session,
            };

      yield* mcpPost(
        { jsonrpc: "2.0", method: "notifications/initialized" },
        headers
      );

      const listed = yield* mcpPost(
        { id: 2, jsonrpc: "2.0", method: "tools/list", params: {} },
        headers
      );

      const { result } = yield* decodeMcpBody(yield* listed.text);
      const { tools } = yield* Schema.decodeUnknownEffect(ToolsList)(result);

      expect(tools.map((tool) => tool.name)).toEqual(
        capabilities.map((capability) => capability.contract.name)
      );
      expect(
        tools.find((tool) => tool.name === "listProjects")?.annotations
          ?.readOnlyHint
      ).toBe(true);

      const called = yield* mcpPost(
        {
          id: 3,
          jsonrpc: "2.0",
          method: "tools/call",
          params: { arguments: {}, name: "listProjects" },
        },
        headers
      );

      expect(
        JSON.stringify((yield* decodeMcpBody(yield* called.text)).result)
      ).toContain(project.name);
    }).pipe(Effect.provide(AppLayer))
  );

  it.effect(
    "saves an agent's unsaved edits as a version when its MCP session ends",
    () =>
      Effect.gen(function* savesOnSessionEnd() {
        const client = yield* HttpApiClient.make(http.api);

        const initialized = yield* mcpPost(
          {
            id: 1,
            jsonrpc: "2.0",
            method: "initialize",
            params: {
              capabilities: {},
              clientInfo: { name: "film-agent", version: "0.0.0" },
              protocolVersion: "2025-06-18",
            },
          },
          {}
        );

        const session = initialized.headers["mcp-session-id"] ?? "";

        const headers = {
          "mcp-protocol-version": "2025-06-18",
          "mcp-session-id": session,
        };

        yield* mcpPost(
          { jsonrpc: "2.0", method: "notifications/initialized" },
          headers
        );

        const call = (id: number, name: string, args: Record<string, string>) =>
          mcpPost(
            {
              id,
              jsonrpc: "2.0",
              method: "tools/call",
              params: { arguments: args, name },
            },
            headers
          ).pipe(Effect.flatMap((response) => response.text));

        yield* call(2, "createProject", { name: "Agent film" });
        yield* call(3, "toggleEffect", {
          effectId: "crt",
          projectId: "agent-film",
        });

        const before = yield* client.capabilities.listVersions({
          payload: { projectId: ProjectId.make("agent-film") },
        });

        expect(before).toEqual([]);

        const ended = yield* HttpClientRequest.delete(MCP_PATH).pipe(
          HttpClientRequest.setHeaders(headers),
          HttpClient.execute
        );

        expect(ended.status).toBe(204);

        const after = yield* client.capabilities.listVersions({
          payload: { projectId: ProjectId.make("agent-film") },
        });

        expect(after.map((version) => version.label)).toEqual([
          `agent: film-agent session ${session.slice(0, 8)}`,
        ]);
        expect(after[0]?.revision).toBe(1);
      }).pipe(Effect.provide(AppLayer))
  );

  it("shows a still to agents as an image with its details as text", () => {
    const [image, text] = stillContent({
      file: "/data/cache/media/stills/laax/r3-0-64x36.jpg",
      height: 36,
      jpeg: "/9j/4AAQ",
      projectId: ProjectId.make("laax"),
      revision: Revision.make(3),
      tUs: Micros.make(0),
      url: "/media/stills/laax/r3-0-64x36.jpg",
      width: 64,
    });

    expect(image).toEqual({
      data: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
      mimeType: "image/jpeg",
      type: "image",
    });
    expect(JSON.parse(text?.text ?? "{}")).not.toHaveProperty("jpeg");
    expect(text?.text).toContain("/media/stills/laax/r3-0-64x36.jpg");
  });

  it.effect("serves the web app at / and the OpenAPI document", () =>
    Effect.gen(function* servesWebApp() {
      const page = yield* HttpClient.get("/");
      expect(page.status).toBe(200);
      expect(yield* page.text).toContain("<title>Tape Deck</title>");

      const openapi = yield* HttpClient.get("/openapi.json");
      expect(openapi.status).toBe(200);
      expect(yield* openapi.text).toContain('"/api/listProjects"');
    }).pipe(Effect.provide(AppLayer))
  );

  it.effect("serves a prepared copy under /media with byte ranges", () =>
    Effect.gen(function* servesMediaRanges() {
      const response = yield* HttpClientRequest.get(`/media/${PREPARED}`).pipe(
        HttpClientRequest.setHeader("range", "bytes=10-19"),
        HttpClient.execute
      );

      const body = new Uint8Array(yield* response.arrayBuffer);

      expect(response.status).toBe(206);
      expect(response.headers["content-type"]).toBe("video/mp4");
      expect([...body]).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    }).pipe(Effect.provide(AppLayer))
  );

  it.effect(
    "serves a project's exports under /media/exports with byte ranges, and nothing else from the project folder",
    () =>
      Effect.gen(function* servesExports() {
        const response = yield* HttpClientRequest.get(
          `/media/exports/laax-test/${EXPORTED}`
        ).pipe(
          HttpClientRequest.setHeader("range", "bytes=100-103"),
          HttpClient.execute
        );

        const body = new Uint8Array(yield* response.arrayBuffer);

        expect(response.status).toBe(206);
        expect(response.headers["content-type"]).toBe("video/mp4");
        expect([...body]).toEqual([700, 707, 714, 721].map((n) => n % 256));

        const refused = yield* Effect.forEach(
          [
            "/media/exports/laax-test/notes.json",
            "/media/exports/laax-test/..%2Fproject.json",
            "/media/exports/Not_A_Project/laax-test-v2.mp4",
            "/media/exports/laax-test/laax-test-v9.mp4",
          ],
          (url) =>
            HttpClient.get(url).pipe(Effect.map((answer) => answer.status)),
          { concurrency: 1 }
        );

        expect(refused).toEqual([404, 404, 404, 404]);
      }).pipe(Effect.provide(AppLayer))
  );

  it.effect("streams the progress of a prepare job on /events", () =>
    Effect.gen(function* streamsJobProgress() {
      const client = yield* HttpApiClient.make(http.api);
      const response = yield* HttpClient.get(EVENTS_PATH);

      expect(response.headers["content-type"]).toContain("text/event-stream");

      const connected = yield* Deferred.make<true>();
      const clipId = clipIdOf(FIXTURE_TRIP, "DJI_20260115170814_0004_D.MP4");

      const collector = yield* response.stream.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.tap((line) =>
          line === ": connected"
            ? Deferred.succeed(connected, true)
            : Effect.void
        ),
        Stream.filter((line) => line.startsWith("data: ")),
        Stream.map((line) => line.slice("data: ".length)),
        Stream.takeUntil((data) => data.includes('"state":"done"')),
        Stream.runCollect,
        Effect.forkChild
      );

      yield* Deferred.await(connected);

      const started = yield* client.capabilities.prepareClip({
        payload: { clipId },
      });

      expect(started.preview).toBe("preparing");

      const states = yield* Fiber.join(collector);

      expect(states.at(-1)).toContain(clipId);

      const ready = yield* client.capabilities.prepareClip({
        payload: { clipId },
      });

      expect(ready.preview).toBe("ready");
      expect(
        (yield* HttpClient.get(ready.previewUrl ?? "/missing")).status
      ).toBe(200);
    }).pipe(Effect.scoped, Effect.provide(AppLayer))
  );
});
