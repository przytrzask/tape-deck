import { Schema } from "effect";

export class ProjectsUnavailable extends Schema.TaggedError<
  ProjectsUnavailable,
  { readonly brand: unique symbol }
>()("ProjectsUnavailable", { message: Schema.String }) {}
