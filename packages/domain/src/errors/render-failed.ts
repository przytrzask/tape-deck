import { Schema } from "effect";

export class RenderFailed extends Schema.TaggedError<
  RenderFailed,
  { readonly brand: unique symbol }
>()(
  "RenderFailed",
  {
    message: Schema.String,
    step: Schema.String,
  },
  { httpApiStatus: 503 }
) {}
