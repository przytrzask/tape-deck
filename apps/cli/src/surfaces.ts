// @effect-diagnostics-next-line nodeBuiltinImport:off -- The Node HTTP server is the one place where nothing in Effect wraps the built-in: `NodeHttpServer.layer` takes a `node:http` server factory.
import { createServer } from "node:http";

import { NodeHttpServer } from "@effect/platform-node";
import { toHttpApi, toRpc, toToolkit } from "@tape-deck/capability";
import {
  AgentEdits,
  Caller,
  CoreServices,
  EXPORTS_SEGMENT,
  Events,
  MEDIA_PREFIX,
  TapeDeckConfig,
  Versions,
  agentCaller,
  cachePaths,
  capabilities,
} from "@tape-deck/core";
import { EXPORT_NAME, ProjectId, ServerEvent } from "@tape-deck/domain";
import type { ServerEventValue, StillValue } from "@tape-deck/domain";
import { PlaywrightRenderer } from "@tape-deck/renderer";
import { Effect, Layer, Logger, Path, Result, Schema, Stream } from "effect";
import { McpServer } from "effect/ai";
import { Base64 } from "effect/encoding";
import {
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
  HttpStaticServer,
} from "effect/http";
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

const MCP_SESSION_HEADER = "mcp-session-id";

export const agentSessions = McpServer.middleware(
  Effect.gen(function* agentSessionsMiddleware() {
    const agentEdits = yield* AgentEdits;

    return (effect, { requestContext, sessionId }) => {
      const caller = agentCaller(
        sessionId ?? `stdio-${requestContext.clientId}`,
        requestContext.clientInfo?.name ?? "mcp client"
      );

      return agentEdits
        .touch(caller)
        .pipe(Effect.andThen(Effect.provideService(effect, Caller, caller)));
    };
  })
);

export const stillContent = (still: StillValue) => {
  const { jpeg, ...rest } = still;

  return [
    {
      data: Result.getOrElse(Base64.decode(jpeg), () => new Uint8Array()),
      mimeType: "image/jpeg",
      type: "image" as const,
    },
    { text: JSON.stringify(rest), type: "text" as const },
  ];
};

const toolkitServer = McpServer.toolkit(tools.toolkit, {
  content: { getStill: stillContent },
}).pipe(Layer.provide(agentSessions.layer), Layer.provideMerge(tools.layer));

export const closedSessions = HttpRouter.middleware(
  Effect.gen(function* closedSessionsMiddleware() {
    const versions = yield* Versions;

    return (httpEffect) =>
      Effect.gen(function* closeEndedSession() {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const response = yield* httpEffect;
        const session = request.headers[MCP_SESSION_HEADER];

        if (
          request.method === "DELETE" &&
          request.url.split("?")[0] === MCP_PATH &&
          response.status < 300 &&
          session !== undefined
        ) {
          yield* versions.closeSession(session);
        }

        return response;
      });
  }),
  { global: true }
);

const mcpRoutes = Layer.merge(
  toolkitServer.pipe(
    Layer.provide(
      McpServer.layerHttp({
        ...mcpIdentity,
        allowSessionTermination: true,
        path: MCP_PATH,
        protocols: mcpProtocols,
      })
    )
  ),
  closedSessions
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

export const EXPORTS_PATH = `${MEDIA_PREFIX}/${EXPORTS_SEGMENT}`;

const isProjectId = Schema.is(ProjectId);

export const exportRoutes = Layer.unwrap(
  Effect.gen(function* exportRoutes() {
    const { dataDir } = yield* TapeDeckConfig;
    const path = yield* Path.Path;
    const paths = cachePaths(path, dataDir);

    return HttpRouter.add(
      "GET",
      `${EXPORTS_PATH}/:projectId/:file`,
      Effect.gen(function* serveExport() {
        const params = yield* HttpRouter.params;
        const projectId = params.projectId ?? "";
        const file = params.file ?? "";

        if (!isProjectId(projectId) || !EXPORT_NAME.test(file)) {
          return HttpServerResponse.text("Not found", { status: 404 });
        }

        const request = yield* HttpServerRequest.HttpServerRequest;

        const serve = yield* HttpStaticServer.make({
          mimeTypes: MEDIA_TYPES,
          root: paths.exportsDir(projectId),
        });

        return yield* serve.pipe(
          Effect.provideService(
            HttpServerRequest.HttpServerRequest,
            request.modify({ url: `/${encodeURIComponent(file)}` })
          )
        );
      }).pipe(
        Effect.orElseSucceed(() =>
          HttpServerResponse.text("Not found", { status: 404 })
        )
      )
    );
  })
);

export const routes = Layer.mergeAll(
  apiRoutes,
  rpcRoutes,
  mcpRoutes,
  eventRoutes,
  exportRoutes,
  mediaRoutes
);

export const webRoot = new URL("../../web/dist/", import.meta.url).pathname;

export const webRoutes = (root: string) =>
  HttpStaticServer.layer({ root, spa: true });

export const appRoutes = (root: string) =>
  Layer.mergeAll(routes, webRoutes(root));

export const SHUTDOWN_GRACE = "2 seconds";

export const serverLayer = (host: string, port: number) =>
  NodeHttpServer.layer(() => createServer(), {
    gracefulShutdownTimeout: SHUTDOWN_GRACE,
    host,
    port,
  });

export const configuredServerLayer = Layer.unwrap(
  Effect.gen(function* configuredServer() {
    const { host, port } = yield* TapeDeckConfig;

    return serverLayer(host, port);
  })
);

export const hostServices = (root: string) =>
  Layer.merge(CoreServices, PlaywrightRenderer.layer({ webRoot: root }));

export const HostServices = hostServices(webRoot);

export const webServer = HttpRouter.serve(appRoutes(webRoot)).pipe(
  Layer.provide(HostServices),
  Layer.provide(configuredServerLayer)
);

export const mcpServer = toolkitServer.pipe(
  Layer.provide(
    McpServer.layerStdio({ ...mcpIdentity, protocols: mcpProtocols })
  ),
  Layer.provide(HostServices),
  Layer.provide(Layer.succeed(Logger.LogToStderr, true))
);
