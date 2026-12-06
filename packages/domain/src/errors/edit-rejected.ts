import { Schema } from "effect";

export class EditRejected extends Schema.TaggedError<
  EditRejected,
  { readonly brand: unique symbol }
>()(
  "EditRejected",
  {
    projectId: Schema.String,
    message: Schema.String,
  },
  { httpApiStatus: 422 }
) {}
