import { Schema } from "effect";

export class ClipNotFound extends Schema.TaggedError<
  ClipNotFound,
  { readonly brand: unique symbol }
>()(
  "ClipNotFound",
  {
    clipId: Schema.String,
    message: Schema.String,
  },
  { httpApiStatus: 404 }
) {}
