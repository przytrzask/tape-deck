import { defineContract } from "@tape-deck/capability/contract";
import { Schema } from "effect";

import { ProjectId, Revision } from "./ids.js";

export const ProjectSummary = Schema.Struct({
  id: ProjectId,
  name: Schema.String,
  revision: Revision,
});

export class ProjectUnreadable extends Schema.TaggedError<
  ProjectUnreadable,
  { readonly brand: unique symbol }
>()("ProjectUnreadable", {
  file: Schema.String,
  message: Schema.String,
}) {}

export const listProjectsContract = defineContract("listProjects", {
  annotations: { idempotent: true, readOnly: true },
  description:
    "List the saved film projects on this host, sorted by name. Each entry has the project id, its name and its revision.",
  failure: ProjectUnreadable,
  input: Schema.Struct({}),
  output: Schema.Array(ProjectSummary),
});

export const contracts = [listProjectsContract] as const;
