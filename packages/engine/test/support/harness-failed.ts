import { Schema } from "effect";

export class HarnessFailed extends Schema.TaggedError<
  HarnessFailed,
  { readonly brand: unique symbol }
>()("HarnessFailed", { message: Schema.String, step: Schema.String }) {}
