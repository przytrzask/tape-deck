import type { ProjectSnapshotValue, RenderFailed } from "@tape-deck/domain";
import { Context } from "effect";
import type { Effect } from "effect";

export interface StillRequest {
  readonly height: number;
  readonly snapshot: ProjectSnapshotValue;
  readonly tUs: number;
  readonly width: number;
}

export class Renderer extends Context.Service<
  Renderer,
  {
    readonly gpu: Effect.Effect<string, RenderFailed>;
    readonly still: (
      request: StillRequest
    ) => Effect.Effect<Uint8Array, RenderFailed>;
  }
>()("@tape-deck/core/Renderer") {}
