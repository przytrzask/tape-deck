import { ProjectId, ProjectSnapshot } from "@tape-deck/domain";
import { Effect } from "effect";
import { Command } from "effect/ui";

import { RequestFailed } from "./request-failed.js";
import { TapeDeckRpc } from "./rpc.js";

const failed = (cause: { readonly message: string }) =>
  new RequestFailed({ message: cause.message });

export class LoadProject extends Command.Service<LoadProject>()(
  "tape-deck/LoadProject",
  {
    args: { projectId: ProjectId },
    error: RequestFailed,
    success: ProjectSnapshot,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* loadProjectCommand() {
      const rpc = yield* TapeDeckRpc;

      return ({ projectId }) =>
        rpc.getProject({ projectId }).pipe(Effect.mapError(failed));
    })
  );
}
