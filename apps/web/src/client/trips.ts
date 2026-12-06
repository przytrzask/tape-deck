import { TripSummary } from "@tape-deck/domain";
import { Effect, Schema } from "effect";
import { Query } from "effect/ui";

import {
  FootageRequestFailed,
  retryWhileOffline,
  toFootageFailure,
} from "./footage-offline.js";
import { TapeDeckRpc } from "./rpc.js";

export class ListTrips extends Query.Service<ListTrips>()(
  "tape-deck/ListTrips",
  {
    error: FootageRequestFailed,
    refetchInterval: retryWhileOffline,
    staleTime: "30 seconds",
    success: Schema.Array(TripSummary),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* listTripsQuery() {
      const rpc = yield* TapeDeckRpc;

      return () => rpc.listTrips({}).pipe(Effect.mapError(toFootageFailure));
    })
  );
}
