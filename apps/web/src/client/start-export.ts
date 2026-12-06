import { Job, ProjectId } from "@tape-deck/domain";
import { Effect } from "effect";
import { Command } from "effect/ui";

import { RequestFailed } from "./request-failed.js";
import { TapeDeckRpc } from "./rpc.js";

const failed = (cause: { readonly message: string }) =>
  new RequestFailed({ message: cause.message });

export class StartExport extends Command.Service<StartExport>()(
  "tape-deck/StartExport",
  {
    args: { projectId: ProjectId },
    error: RequestFailed,
    success: Job,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* startExportCommand() {
      const rpc = yield* TapeDeckRpc;

      return ({ projectId }) =>
        rpc.startExport({ projectId }).pipe(Effect.mapError(failed));
    })
  );
}
