import { Schema } from "effect";

export class ProjectNotFound extends Schema.TaggedError<
  ProjectNotFound,
  { readonly brand: unique symbol }
>()(
  "ProjectNotFound",
  {
    projectId: Schema.String,
    message: Schema.String,
  },
  { httpApiStatus: 404 }
) {}
