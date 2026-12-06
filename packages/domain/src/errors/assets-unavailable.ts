import { Schema } from "effect";

export class AssetsUnavailable extends Schema.TaggedError<
  AssetsUnavailable,
  { readonly brand: unique symbol }
>()(
  "AssetsUnavailable",
  {
    folder: Schema.String,
    message: Schema.String,
  },
  { httpApiStatus: 503 }
) {}
