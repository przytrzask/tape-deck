import { Schema } from "effect";

export class VersionNotFound extends Schema.TaggedError<
  VersionNotFound,
  { readonly brand: unique symbol }
>()(
  "VersionNotFound",
  {
    message: Schema.String,
    projectId: Schema.String,
    versionId: Schema.String,
  },
  { httpApiStatus: 404 }
) {}
