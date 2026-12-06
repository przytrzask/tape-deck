import { Schema } from "effect";

export class ClipUnreadable extends Schema.TaggedError<
  ClipUnreadable,
  { readonly brand: unique symbol }
>()(
  "ClipUnreadable",
  {
    file: Schema.String,
    message: Schema.String,
  },
  { httpApiStatus: 422 }
) {}
