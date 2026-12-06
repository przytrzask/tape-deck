import { ServerEvent } from "@tape-deck/domain";
import type { ServerEventValue } from "@tape-deck/domain";
import { Context, Effect, Layer, Option, Queue, Schema, Stream } from "effect";

export const EVENTS_URL = "/events";

const decodeEvent = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.toCodecJson(ServerEvent))
);

const TAGS = ["JobProgress", "ProjectChanged", "VersionsChanged"] as const;

export class ServerEvents extends Context.Service<
  ServerEvents,
  { readonly stream: Stream.Stream<ServerEventValue> }
>()("@tape-deck/web/ServerEvents") {
  static readonly layer = Layer.succeed(this, {
    stream: Stream.callback<ServerEventValue>((queue) => {
      const onMessage = (message: MessageEvent<string>) => {
        Option.map(decodeEvent(message.data), (event) =>
          Queue.offerUnsafe(queue, event)
        );
      };

      return Effect.acquireRelease(
        Effect.sync(() => {
          const source = new EventSource(EVENTS_URL);

          for (const tag of TAGS) {
            source.addEventListener(tag, onMessage);
          }

          return source;
        }),
        (source) =>
          Effect.sync(() => {
            source.close();
          })
      );
    }),
  });

  static readonly layerEmpty = Layer.succeed(this, { stream: Stream.never });
}
