import { describe, expect, it } from "@effect/vitest";
import { ProjectId, ServerEvent, VersionsChanged } from "@tape-deck/domain";
import { Effect, Fiber, Schema, Stream } from "effect";

import { sharedEvents } from "../src/client/events.js";
import type { EventFeed } from "../src/client/events.js";

class FakeFeed implements EventFeed {
  closed = false;
  readonly #listeners: ((message: MessageEvent<string>) => void)[] = [];

  addEventListener(
    _tag: string,
    listener: (message: MessageEvent<string>) => void
  ) {
    this.#listeners.push(listener);
  }

  close() {
    this.closed = true;
  }

  send(data: string) {
    for (const listener of this.#listeners) {
      listener(new MessageEvent("message", { data }));
    }
  }
}

const MAX_ROUNDS = 100;

const versionsChanged = (projectId: string) =>
  Schema.encodeSync(Schema.fromJsonString(Schema.toCodecJson(ServerEvent)))(
    VersionsChanged.make({ projectId: ProjectId.make(projectId) })
  );

describe("server events", () => {
  it.effect(
    "every panel listens on one /events connection, so the preview videos keep the browser's six connections per host",
    () =>
      Effect.scoped(
        Effect.gen(function* serverEvents() {
          const feeds: FakeFeed[] = [];

          const { stream } = yield* sharedEvents(() => {
            const feed = new FakeFeed();

            feeds.push(feed);

            return feed;
          });

          const listeners = yield* Effect.forEach([0, 1, 2, 3], () =>
            stream.pipe(Stream.take(1), Stream.runCollect, Effect.forkScoped)
          );

          for (
            let round = 0;
            round < MAX_ROUNDS &&
            listeners.some((fiber) => fiber.pollUnsafe() === undefined);
            round += 1
          ) {
            for (const feed of feeds) {
              feed.send(versionsChanged("laax-short"));
            }

            yield* Effect.yieldNow;
          }

          const heard = yield* Fiber.joinAll(listeners);

          expect(feeds).toHaveLength(1);
          expect(heard.map((events) => events.length)).toStrictEqual([
            1, 1, 1, 1,
          ]);
          expect(feeds.every((feed) => feed.closed)).toBe(true);
        })
      )
  );
});
