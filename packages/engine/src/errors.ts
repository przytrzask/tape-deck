import { Data } from "effect";

export class EngineFailed extends Data.TaggedError("EngineFailed")<{
  readonly log: string;
  readonly message: string;
  readonly pass: string;
  readonly reason: "no-2d" | "no-webgl2" | "shader";
}> {}
