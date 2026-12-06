import { FILM_CHUNK_PATH, FILM_FRAMES_PATH } from "@tape-deck/domain";
import { Context, Effect, Layer } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { RequestFailed } from "./request-failed.js";

export class RenderHost extends Context.Service<
  RenderHost,
  {
    readonly chunk: (
      at: number,
      data: Uint8Array
    ) => Effect.Effect<void, RequestFailed>;
    readonly frames: (done: number) => Effect.Effect<void, RequestFailed>;
  }
>()("@tape-deck/web/RenderHost") {
  static readonly layer = Layer.effect(
    RenderHost,
    Effect.gen(function* makeRenderHost() {
      const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);

      const send = (request: HttpClientRequest.HttpClientRequest) =>
        client.execute(request).pipe(
          Effect.asVoid,
          Effect.mapError(
            (cause) =>
              new RequestFailed({
                message: `The host did not take ${request.url}: ${cause.message}`,
              })
          )
        );

      return RenderHost.of({
        chunk: (at, data) =>
          send(
            HttpClientRequest.post(FILM_CHUNK_PATH).pipe(
              HttpClientRequest.setUrlParam("at", String(at)),
              HttpClientRequest.bodyUint8Array(data)
            )
          ),
        frames: (done) =>
          send(
            HttpClientRequest.post(FILM_FRAMES_PATH).pipe(
              HttpClientRequest.setUrlParam("done", String(done))
            )
          ),
      });
    })
  ).pipe(Layer.provide(FetchHttpClient.layer));
}
