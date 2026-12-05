import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { ListProjects } from "../client/projects.js";

const ProjectListMessage = UiSchema.TaggedEnum({});

export const ProjectListNoDeps = Html.component({
  message: ProjectListMessage,
  model: Schema.Struct({}),
  name: "ProjectList",
  queries: { projects: { args: () => ({}), query: ListProjects } },
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    h.section
      .attr("class", "projects")
      .attr("aria-label", "Projects")
      .children(
        h.h2("PROJECTS"),
        AsyncResult.match(h.queries.projects, {
          onFailure: ({ cause }) =>
            h.p
              .attr("class", "alert")
              .attr("role", "alert")
              .children(String(cause)),
          onInitial: () => h.p.attr("class", "hint").children("Loading…"),
          onSuccess: ({ value }) =>
            value.length === 0
              ? h.p
                  .attr("class", "hint")
                  .children(
                    "No projects yet. Ask an agent to make one, or create one here soon."
                  )
              : h.ul.children(
                  value.map((project) =>
                    h.li
                      .key(project.id)
                      .children(
                        h.span(project.name),
                        h.span
                          .attr("class", "hint")
                          .children(`r${project.revision}`)
                      )
                  )
                ),
        })
      ),
});

export const ProjectList = ProjectListNoDeps.pipe(
  Component.provide(ListProjects.layer)
);
