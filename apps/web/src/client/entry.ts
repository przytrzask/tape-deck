import { ProjectId } from "@tape-deck/domain";
import { Effect, Layer, Option, Schema } from "effect";
import { BrowserHost } from "effect/ui/html";

import { App } from "../app.js";
import { ServerEvents } from "./events.js";
import { projectFromHash } from "./location.js";
import { TapeDeckRpc } from "./rpc.js";

const root = document.querySelector("#app");

const initial = Option.getOrNull(
  Schema.decodeUnknownOption(ProjectId)(projectFromHash(location.hash))
);

if (root instanceof HTMLElement) {
  Layer.launch(
    BrowserHost.mount(App, { initial }, root).pipe(
      Layer.provide([TapeDeckRpc.layer, ServerEvents.layer])
    )
  ).pipe(Effect.runFork);
}
