import { ProjectId, VersionSummary } from "@tape-deck/domain";
import { Effect, Schema } from "effect";
import { Command } from "effect/ui";

import { RequestFailed } from "./request-failed.js";
import { TapeDeckRpc } from "./rpc.js";

const failed = (cause: { readonly message: string }) =>
  new RequestFailed({ message: cause.message });

export class SaveVersion extends Command.Service<SaveVersion>()(
  "tape-deck/SaveVersion",
  {
    args: { label: Schema.String, projectId: ProjectId },
    error: RequestFailed,
    success: VersionSummary,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* saveVersionCommand() {
      const rpc = yield* TapeDeckRpc;

      return ({ label, projectId }) =>
        rpc
          .saveVersion({ label: label.trim(), projectId })
          .pipe(Effect.mapError(failed));
    })
  );
}
