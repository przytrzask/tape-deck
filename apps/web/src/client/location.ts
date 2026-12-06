import { Effect, Schema } from "effect";
import { Command } from "effect/ui";

export const projectFromHash = (hash: string) => {
  const match = /^#\/projects\/(?<id>[a-z0-9-]+)$/u.exec(hash);

  return match?.groups?.id ?? null;
};

export class ShowProjectInUrl extends Command.Service<ShowProjectInUrl>()(
  "tape-deck/ShowProjectInUrl",
  { args: { projectId: Schema.NullOr(Schema.String) } }
) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ projectId }) =>
      Effect.sync(() => {
        const hash = projectId === null ? "" : `#/projects/${projectId}`;

        history.replaceState(null, "", `${location.pathname}${hash}`);
      })
    )
  );
}
