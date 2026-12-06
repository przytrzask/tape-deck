import { Effect, Schema, Stream } from "effect";
import { Mount } from "effect/ui";

const reveal = (list: HTMLElement) => {
  const item = list.querySelector<HTMLElement>("[aria-pressed='true']");

  if (item === null) {
    return;
  }

  const box = list.getBoundingClientRect();
  const at = item.getBoundingClientRect();

  if (at.top >= box.top && at.bottom <= box.bottom) {
    return;
  }

  list.scrollTop += at.top - box.top - (list.clientHeight - at.height) / 2;
};

export const ChosenInView = Mount.make(
  "ChosenInView",
  { args: { chosen: Schema.String } },
  (list: HTMLElement, _args, changes) =>
    changes.pipe(
      Stream.runForEach(() =>
        Effect.sync(() => {
          reveal(list);
        })
      )
    )
);
