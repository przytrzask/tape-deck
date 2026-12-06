import { Schema } from "effect";

export class ProjectExists extends Schema.TaggedError<
  ProjectExists,
  { readonly brand: unique symbol }
>()(
  "ProjectExists",
  {
    projectId: Schema.String,
    message: Schema.String,
  },
  { httpApiStatus: 409 }
) {}
