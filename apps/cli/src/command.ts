import { toCommand } from "@tape-deck/capability";
import { TapeDeckConfig } from "@tape-deck/core";
import { Console, Effect, Layer } from "effect";
import { Command } from "effect/cli";

import { ServeFailed } from "./serve-failed.js";
import {
  HostServices,
  capabilities,
  http,
  mcpServer,
  webServer,
} from "./surfaces.js";
import { VERSION } from "./version.js";

export { VERSION } from "./version.js";

const capabilityCommands = capabilities.map((capability) =>
  toCommand(capability).pipe(
    Command.provide(Layer.provideMerge(HostServices, TapeDeckConfig.layer))
  )
);

const openapiCommand = Command.make("openapi", {}, () =>
  Console.log(JSON.stringify(http.openApi(), null, 2))
).pipe(Command.withDescription("Print the OpenAPI document for /api"));

const serveCommand = Command.make("serve", {}, () =>
  Effect.gen(function* serve() {
    const { host, port } = yield* TapeDeckConfig;

    return yield* Layer.launch(webServer).pipe(
      Effect.catchTag("ServeError", (failure) =>
        Effect.fail(
          new ServeFailed({ host, port, reason: String(failure.cause) })
        )
      )
    );
  })
).pipe(
  Command.withDescription(
    "Serve the web app, /rpc, /api/*, /openapi.json, /docs and MCP at /mcp on TAPEDECK_HOST:TAPEDECK_PORT until interrupted"
  ),
  Command.provide(TapeDeckConfig.layer)
);

const mcpCommand = Command.make("mcp", {}, () =>
  Layer.launch(mcpServer).pipe(Effect.orDie)
).pipe(
  Command.withDescription("Serve the contracts as MCP tools over stdio"),
  Command.provide(TapeDeckConfig.layer)
);

export const rootCommand = Command.make("tapedeck").pipe(
  Command.withDescription(
    "Tape Deck: a live VHS effects rack for holiday films. One set of actions for the browser, scripts and agents."
  ),
  Command.withSubcommands([
    ...capabilityCommands,
    openapiCommand,
    serveCommand,
    mcpCommand,
  ])
);

export const runCommand = Command.runWith(rootCommand, { version: VERSION });
