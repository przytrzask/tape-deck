import { Schema } from "effect";

export class FootageUnavailable extends Schema.TaggedError<
  FootageUnavailable,
  { readonly brand: unique symbol }
>()(
  "FootageUnavailable",
  {
    folder: Schema.String,
    message: Schema.String,
  },
  { httpApiStatus: 503 }
) {}
