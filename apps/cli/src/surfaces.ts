// @effect-diagnostics-next-line nodeBuiltinImport:off -- The Node HTTP server is the one place where nothing in Effect wraps the built-in: `NodeHttpServer.layer` takes a `node:http` server factory.
import { createServer } from "node:http";

import { NodeHttpServer } from "@effect/platform-node";
import { toHttpApi, toToolkit } from "@rat-stack/capability";
import { capabilities as coreCapabilities } from "@rat-stack/core";
import { Layer, Logger } from "effect";
import { McpServer } from "effect/ai";
import { HttpRouter } from "effect/http";
import { HttpApiBuilder, HttpApiScalar } from "effect/http-api";

import { mcpProtocols } from "./mcp-protocols.js";
import { VERSION } from "./version.js";

export const capabilities = [...coreCapabilities] as const;

export const http = toHttpApi("RatStack", capabilities);

export const tools = toToolkit(capabilities);

export const routes = Layer.merge(
  HttpApiBuilder.layer(http.api, { openapiPath: "/openapi.json" }).pipe(
    Layer.provide(http.layer)
  ),
  HttpApiScalar.layer(http.api, { path: "/docs" })
);

export const SERVE_HOST = "127.0.0.1";

export const serverLayer = (port: number) =>
  NodeHttpServer.layer(() => createServer(), { host: SERVE_HOST, port });

export const webServer = (port: number) =>
  HttpRouter.serve(routes).pipe(Layer.provide(serverLayer(port)));

const stdio = McpServer.layerStdio({
  name: "rat-stack",
  protocols: mcpProtocols,
  version: VERSION,
});

export const mcpServer = McpServer.toolkit(tools.toolkit).pipe(
  Layer.provideMerge(tools.layer),
  Layer.provide(stdio),
  Layer.provide(Layer.succeed(Logger.LogToStderr, true))
);
