// @effect-diagnostics-next-line nodeBuiltinImport:off -- The Node HTTP server is the one place where nothing in Effect wraps the built-in: `NodeHttpServer.layer` takes a `node:http` server factory.
import { createServer } from "node:http";

import { NodeHttpServer } from "@effect/platform-node";
import { toHttpApi, toRpc, toToolkit } from "@tape-deck/capability";
import {
  CoreServices,
  Events,
  MEDIA_PREFIX,
  TapeDeckConfig,
  cachePaths,
  capabilities,
} from "@tape-deck/core";
import { ServerEvent } from "@tape-deck/domain";
import type { ServerEventValue } from "@tape-deck/domain";
import { Effect, Layer, Logger, Path, Schema, Stream } from "effect";
import { McpServer } from "effect/ai";
import { HttpRouter, HttpServerResponse, HttpStaticServer } from "effect/http";
import { HttpApiBuilder, HttpApiScalar } from "effect/http-api";
import { RpcSerialization, RpcServer } from "effect/rpc";

import { mcpProtocols } from "./mcp-protocols.js";
import { VERSION } from "./version.js";

export { capabilities } from "@tape-deck/core";

export const API_PREFIX = "/api";

export const RPC_PATH = "/rpc";

export const MCP_PATH = "/mcp";

export const EVENTS_PATH = "/events";

const HEARTBEAT = "15 seconds";

const MEDIA_TYPES = {
  jpg: "image/jpeg",
  m4v: "video/mp4",
  mov: "video/quicktime",
  mp4: "video/mp4",
  webm: "video/webm",
};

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

const encodeEvent = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(ServerEvent))
);

const sseText = (event: ServerEventValue) =>
  encodeEvent(event).pipe(
    Effect.match({
      onFailure: () => "",
      onSuccess: (data) => `event: ${event._tag}\ndata: ${data}\n\n`,
    })
  );

export const eventRoutes = Layer.unwrap(
  Effect.gen(function* eventRoutes() {
    const events = yield* Events;

    const body = Stream.unwrap(
      events.subscribe.pipe(
        Effect.map((stream) =>
          Stream.make(": connected\n\n").pipe(
            Stream.concat(
              stream.pipe(
                Stream.mapEffect(sseText),
                Stream.merge(
                  Stream.tick(HEARTBEAT).pipe(Stream.map(() => ": ping\n\n"))
                )
              )
            )
          )
        )
      )
    ).pipe(Stream.encodeText);

    return HttpRouter.add(
      "GET",
      EVENTS_PATH,
      Effect.sync(() =>
        HttpServerResponse.stream(body, {
          contentType: "text/event-stream",
          headers: { "cache-control": "no-cache" },
        })
      )
    );
  })
);

export const mediaRoutes = Layer.unwrap(
  Effect.gen(function* mediaRoutes() {
    const { dataDir } = yield* TapeDeckConfig;
    const path = yield* Path.Path;

    return HttpStaticServer.layer({
      mimeTypes: MEDIA_TYPES,
      prefix: MEDIA_PREFIX,
      root: cachePaths(path, dataDir).mediaRoot,
    });
  })
);

export const routes = Layer.mergeAll(
  apiRoutes,
  rpcRoutes,
  mcpRoutes,
  eventRoutes,
  mediaRoutes
);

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
  Layer.provide(CoreServices),
  Layer.provide(configuredServerLayer)
);

export const mcpServer = toolkitServer.pipe(
  Layer.provide(
    McpServer.layerStdio({ ...mcpIdentity, protocols: mcpProtocols })
  ),
  Layer.provide(CoreServices),
  Layer.provide(Layer.succeed(Logger.LogToStderr, true))
);
