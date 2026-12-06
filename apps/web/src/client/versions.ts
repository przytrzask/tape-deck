import { ProjectId, VersionSummary } from "@tape-deck/domain";
import { Effect, Schema } from "effect";
import { Query } from "effect/ui";

import { RequestFailed } from "./request-failed.js";
import { TapeDeckRpc } from "./rpc.js";

const failed = (cause: { readonly message: string }) =>
  new RequestFailed({ message: cause.message });

export class ListVersions extends Query.Service<ListVersions>()(
  "tape-deck/ListVersions",
  {
    args: { projectId: ProjectId, serial: Schema.Int },
    error: RequestFailed,
    staleTime: "5 minutes",
    success: Schema.Array(VersionSummary),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* listVersionsQuery() {
      const rpc = yield* TapeDeckRpc;

      return ({ projectId }) =>
        rpc.listVersions({ projectId }).pipe(Effect.mapError(failed));
    })
  );
}
