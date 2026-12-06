import { Schema } from "effect";

export class DataFolderFailed extends Schema.TaggedError<
  DataFolderFailed,
  { readonly brand: unique symbol }
>()(
  "DataFolderFailed",
  {
    path: Schema.String,
    message: Schema.String,
  },
  { httpApiStatus: 500 }
) {}
