import { OverlaySummary } from "@tape-deck/domain";
import { Effect, Schema } from "effect";
import { Query } from "effect/ui";

import { RequestFailed } from "./request-failed.js";
import { TapeDeckRpc } from "./rpc.js";

const failed = (cause: { readonly message: string }) =>
  new RequestFailed({ message: cause.message });

export class ListOverlays extends Query.Service<ListOverlays>()(
  "tape-deck/ListOverlays",
  {
    args: { serial: Schema.Int },
    error: RequestFailed,
    staleTime: "1 minute",
    success: Schema.Array(OverlaySummary),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* listOverlaysQuery() {
      const rpc = yield* TapeDeckRpc;

      return () => rpc.listOverlays({}).pipe(Effect.mapError(failed));
    })
  );
}
