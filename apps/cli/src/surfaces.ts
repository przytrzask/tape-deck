// @effect-diagnostics-next-line nodeBuiltinImport:off -- The Node HTTP server is the one place where nothing in Effect wraps the built-in: `NodeHttpServer.layer` takes a `node:http` server factory.
import { createServer } from "node:http";

import { NodeHttpServer } from "@effect/platform-node";
import { toHttpApi, toRpc, toToolkit } from "@tape-deck/capability";
import { TapeDeckConfig, capabilities } from "@tape-deck/core";
import { Effect, Layer, Logger } from "effect";
import { McpServer } from "effect/ai";
import { HttpRouter, HttpStaticServer } from "effect/http";
import { HttpApiBuilder, HttpApiScalar } from "effect/http-api";
import { RpcSerialization, RpcServer } from "effect/rpc";

import { mcpProtocols } from "./mcp-protocols.js";
import { VERSION } from "./version.js";

export { capabilities } from "@tape-deck/core";

export const API_PREFIX = "/api";

export const RPC_PATH = "/rpc";

export const MCP_PATH = "/mcp";

export const http = toHttpApi("TapeDeck", capabilities, {
  prefix: API_PREFIX,
});

export const tools = toToolkit(capabilities);

export const rpc = toRpc(capabilities);

const mcpIdentity = { name: "tape-deck", version: VERSION } as const;

const apiRoutes = Layer.merge(
  HttpApiBuilder.layer(http.api, { openapiPath: "/openapi.json" }).pipe(
    Layer.provide(http.layer)
  ),
  HttpApiScalar.layer(http.api, { path: "/docs" })
);

const rpcRoutes = RpcServer.layerHttp({
  group: rpc.group,
  path: RPC_PATH,
  protocol: "http",
}).pipe(Layer.provide(rpc.layer), Layer.provide(RpcSerialization.layerJson));

const toolkitServer = McpServer.toolkit(tools.toolkit).pipe(
  Layer.provideMerge(tools.layer)
);

const mcpRoutes = toolkitServer.pipe(
  Layer.provide(
    McpServer.layerHttp({
      ...mcpIdentity,
      path: MCP_PATH,
      protocols: mcpProtocols,
    })
  )
);

export const routes = Layer.mergeAll(apiRoutes, rpcRoutes, mcpRoutes);

export const webRoot = new URL("../../web/dist/", import.meta.url).pathname;

export const webRoutes = (root: string) =>
  HttpStaticServer.layer({ root, spa: true });

export const appRoutes = (root: string) =>
  Layer.mergeAll(routes, webRoutes(root));

export const serverLayer = (host: string, port: number) =>
  NodeHttpServer.layer(() => createServer(), { host, port });

export const configuredServerLayer = Layer.unwrap(
  Effect.gen(function* configuredServer() {
    const { host, port } = yield* TapeDeckConfig;

    return serverLayer(host, port);
  })
);

export const webServer = HttpRouter.serve(appRoutes(webRoot)).pipe(
  Layer.provide(configuredServerLayer)
);

export const mcpServer = toolkitServer.pipe(
  Layer.provide(
    McpServer.layerStdio({ ...mcpIdentity, protocols: mcpProtocols })
  ),
  Layer.provide(Layer.succeed(Logger.LogToStderr, true))
);
