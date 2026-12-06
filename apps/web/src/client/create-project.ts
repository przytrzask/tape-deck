import { ProjectSnapshot } from "@tape-deck/domain";
import { Effect, Schema } from "effect";
import { Command } from "effect/ui";

import { RequestFailed } from "./request-failed.js";
import { TapeDeckRpc } from "./rpc.js";

const failed = (cause: { readonly message: string }) =>
  new RequestFailed({ message: cause.message });

export class CreateProject extends Command.Service<CreateProject>()(
  "tape-deck/CreateProject",
  {
    args: { name: Schema.String },
    error: RequestFailed,
    success: ProjectSnapshot,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* createProjectCommand() {
      const rpc = yield* TapeDeckRpc;

      return ({ name }) =>
        rpc.createProject({ name: name.trim() }).pipe(Effect.mapError(failed));
    })
  );
}
