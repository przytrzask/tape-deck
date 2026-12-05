import { Effect, Layer } from "effect";
import { BrowserHost } from "effect/ui/html";

import { App } from "../app.js";
import { TapeDeckRpc } from "./rpc.js";

const root = document.querySelector("#app");

if (root instanceof HTMLElement) {
  Layer.launch(
    BrowserHost.mount(App, {}, root).pipe(Layer.provide(TapeDeckRpc.layer))
  ).pipe(Effect.runFork);
}
