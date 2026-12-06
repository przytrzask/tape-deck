import { TripSummary } from "@tape-deck/domain";
import { Effect, Schema } from "effect";
import { Query } from "effect/ui";

import { RequestFailed } from "./request-failed.js";
import { TapeDeckRpc } from "./rpc.js";

const failed = (cause: { readonly message: string }) =>
  new RequestFailed({ message: cause.message });

export class ListTrips extends Query.Service<ListTrips>()(
  "tape-deck/ListTrips",
  {
    error: RequestFailed,
    staleTime: "30 seconds",
    success: Schema.Array(TripSummary),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* listTripsQuery() {
      const rpc = yield* TapeDeckRpc;

      return () => rpc.listTrips({}).pipe(Effect.mapError(failed));
    })
  );
}
