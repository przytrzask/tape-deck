import { Schema } from "effect";

export class FramesFailed extends Schema.TaggedError<
  FramesFailed,
  { readonly brand: unique symbol }
>()("FramesFailed", {
  message: Schema.String,
  url: Schema.String,
}) {}
