import type { ServerEventValue } from "@tape-deck/domain";
import { Context, Effect, Layer, PubSub, Stream } from "effect";
import type { Scope } from "effect";

const BUFFER = 512;

export class Events extends Context.Service<
  Events,
  {
    readonly publish: (event: ServerEventValue) => Effect.Effect<void>;
    readonly subscribe: Effect.Effect<
      Stream.Stream<ServerEventValue>,
      never,
      Scope.Scope
    >;
  }
>()("@tape-deck/core/Events") {
  static readonly layer = Layer.effect(
    Events,
    Effect.gen(function* makeEvents() {
      const hub = yield* Effect.acquireRelease(
        PubSub.sliding<ServerEventValue>(BUFFER),
        PubSub.shutdown
      );

      return Events.of({
        publish: (event) => PubSub.publish(hub, event).pipe(Effect.asVoid),
        subscribe: PubSub.subscribe(hub).pipe(
          Effect.map(Stream.fromSubscription)
        ),
      });
    })
  );
}
