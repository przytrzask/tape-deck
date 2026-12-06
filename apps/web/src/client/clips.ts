import { TripClips, TripId } from "@tape-deck/domain";
import { Effect } from "effect";
import { Query } from "effect/ui";

import {
  FootageRequestFailed,
  retryWhileOffline,
  toFootageFailure,
} from "./footage-offline.js";
import { TapeDeckRpc } from "./rpc.js";

export class ListClips extends Query.Service<ListClips>()(
  "tape-deck/ListClips",
  {
    args: { trip: TripId },
    error: FootageRequestFailed,
    refetchInterval: retryWhileOffline,
    staleTime: "30 seconds",
    success: TripClips,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* listClipsQuery() {
      const rpc = yield* TapeDeckRpc;

      return ({ trip }) =>
        rpc.listClips({ trip }).pipe(Effect.mapError(toFootageFailure));
    })
  );
}
