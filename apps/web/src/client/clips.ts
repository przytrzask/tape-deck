import { TripClips, TripId } from "@tape-deck/domain";
import { Effect } from "effect";
import { Query } from "effect/ui";

import { RequestFailed } from "./request-failed.js";
import { TapeDeckRpc } from "./rpc.js";

const failed = (cause: { readonly message: string }) =>
  new RequestFailed({ message: cause.message });

export class ListClips extends Query.Service<ListClips>()(
  "tape-deck/ListClips",
  {
    args: { trip: TripId },
    error: RequestFailed,
    staleTime: "30 seconds",
    success: TripClips,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* listClipsQuery() {
      const rpc = yield* TapeDeckRpc;

      return ({ trip }) =>
        rpc.listClips({ trip }).pipe(Effect.mapError(failed));
    })
  );
}
