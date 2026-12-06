import { MusicSummary } from "@tape-deck/domain";
import { Effect, Schema } from "effect";
import { Query } from "effect/ui";

import { RequestFailed } from "./request-failed.js";
import { TapeDeckRpc } from "./rpc.js";

const failed = (cause: { readonly message: string }) =>
  new RequestFailed({ message: cause.message });

export class ListMusic extends Query.Service<ListMusic>()(
  "tape-deck/ListMusic",
  {
    error: RequestFailed,
    staleTime: "1 minute",
    success: Schema.Array(MusicSummary),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* listMusicQuery() {
      const rpc = yield* TapeDeckRpc;

      return () => rpc.listMusic({}).pipe(Effect.mapError(failed));
    })
  );
}
