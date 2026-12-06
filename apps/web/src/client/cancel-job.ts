import { Job, JobId } from "@tape-deck/domain";
import { Effect } from "effect";
import { Command } from "effect/ui";

import { RequestFailed } from "./request-failed.js";
import { TapeDeckRpc } from "./rpc.js";

const failed = (cause: { readonly message: string }) =>
  new RequestFailed({ message: cause.message });

export class CancelJob extends Command.Service<CancelJob>()(
  "tape-deck/CancelJob",
  {
    args: { jobId: JobId },
    error: RequestFailed,
    success: Job,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* cancelJobCommand() {
      const rpc = yield* TapeDeckRpc;

      return ({ jobId }) =>
        rpc.cancelJob({ jobId }).pipe(Effect.mapError(failed));
    })
  );
}
