import { ProjectSummary } from "@tape-deck/domain/contracts";
import { Effect, Schema } from "effect";
import { Query } from "effect/ui";

import { ProjectsUnavailable } from "./projects-unavailable.js";
import { TapeDeckRpc } from "./rpc.js";

export class ListProjects extends Query.Service<ListProjects>()(
  "tape-deck/ListProjects",
  {
    error: ProjectsUnavailable,
    staleTime: "5 seconds",
    success: Schema.Array(ProjectSummary),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* listProjectsQuery() {
      const rpc = yield* TapeDeckRpc;

      return () =>
        rpc.listProjects({}).pipe(
          Effect.catchTags({
            ProjectUnreadable: (unreadable) =>
              Effect.fail(
                new ProjectsUnavailable({ message: unreadable.message })
              ),
            RpcClientError: (unreachable) =>
              Effect.fail(
                new ProjectsUnavailable({
                  message: `The Tape Deck host did not answer: ${unreachable.message}. Fix: check that \`tapedeck serve\` is running.`,
                })
              ),
          })
        );
    })
  );
}
