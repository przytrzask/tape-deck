import { ExportSummary, ProjectId } from "@tape-deck/domain";
import { Effect, Schema } from "effect";
import { Query } from "effect/ui";

import { RequestFailed } from "./request-failed.js";
import { TapeDeckRpc } from "./rpc.js";

const failed = (cause: { readonly message: string }) =>
  new RequestFailed({ message: cause.message });

export class ListExports extends Query.Service<ListExports>()(
  "tape-deck/ListExports",
  {
    args: { projectId: ProjectId, serial: Schema.Int },
    error: RequestFailed,
    staleTime: "5 minutes",
    success: Schema.Array(ExportSummary),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* listExportsQuery() {
      const rpc = yield* TapeDeckRpc;

      return ({ projectId }) =>
        rpc.listExports({ projectId }).pipe(Effect.mapError(failed));
    })
  );
}
