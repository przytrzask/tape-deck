import type { ProjectSnapshotValue, RenderFailed } from "@tape-deck/domain";
import { Context } from "effect";
import type { Effect } from "effect";

export interface StillRequest {
  readonly height: number;
  readonly snapshot: ProjectSnapshotValue;
  readonly tUs: number;
  readonly width: number;
}

export interface FilmSource {
  readonly clipId: string;
  readonly fps: number;
  readonly startUs: number;
  readonly url: string;
}

export interface FilmRequest {
  readonly fps: number;
  readonly frames: number;
  readonly height: number;
  readonly output: string;
  readonly snapshot: ProjectSnapshotValue;
  readonly sources: readonly FilmSource[];
  readonly width: number;
}

export class Renderer extends Context.Service<
  Renderer,
  {
    readonly film: (
      request: FilmRequest,
      onFrames: (done: number) => Effect.Effect<void>
    ) => Effect.Effect<void, RenderFailed>;
    readonly gpu: Effect.Effect<string, RenderFailed>;
    readonly still: (
      request: StillRequest
    ) => Effect.Effect<Uint8Array, RenderFailed>;
  }
>()("@tape-deck/core/Renderer") {}
