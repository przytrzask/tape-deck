import { NodeHttpServer, NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { toRpcGroup } from "@tape-deck/capability/rpc-group";
import { TapeDeckConfig } from "@tape-deck/core";
import { contracts } from "@tape-deck/domain/contracts";
import { Effect, FileSystem, Layer, Option, Path, Schema } from "effect";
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
  MCP_PATH,
  RPC_PATH,
  appRoutes,
  capabilities,
  http,
  serverLayer,
} from "../src/surfaces.js";

const project = {
  id: "laax-test",
  name: "LAAX test",
  revision: 3,
  schemaVersion: 1,
};

const Fixture = Layer.effect(
  TapeDeckConfig,
  Effect.gen(function* makeFixture() {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dataDir = yield* fs.makeTempDirectoryScoped();
    const projectDir = path.join(dataDir, "projects", project.id);
    yield* fs.makeDirectory(projectDir, { recursive: true });
    yield* fs.writeFileString(
      path.join(projectDir, "project.json"),
      JSON.stringify(project)
    );

    return TapeDeckConfig.of({
      assetsDir: Option.none(),
      dataDir,
      footageDir: Option.none(),
      host: "127.0.0.1",
      port: 0,
    });
  })
);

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
      })
    )
  )
).pipe(
  Layer.provideMerge(NodeHttpServer.layerTest),
  Layer.provide(Fixture),
  Layer.provide(NodeServices.layer)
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
    readonly arguments?: Readonly<Record<string, never>>;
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
});
