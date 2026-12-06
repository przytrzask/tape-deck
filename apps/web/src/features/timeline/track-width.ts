import { Effect, Queue, Stream } from "effect";
import { Mount } from "effect/ui";

export const TrackWidth = Mount.makeStream(
  "TrackWidth",
  {},
  (element: HTMLElement) =>
    Stream.callback<number>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const observer = new ResizeObserver((entries) => {
            const width = entries.at(-1)?.contentRect.width;

            if (width !== undefined && width > 0) {
              Queue.offerUnsafe(queue, width);
            }
          });

          observer.observe(element);
          Queue.offerUnsafe(queue, element.clientWidth);

          return observer;
        }),
        (observer) =>
          Effect.sync(() => {
            observer.disconnect();
          })
      )
    )
);
