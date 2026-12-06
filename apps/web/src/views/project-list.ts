import { ProjectId } from "@tape-deck/domain";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { CreateProject } from "../client/create-project.js";
import { ListProjects } from "../client/projects.js";

const ProjectListMessage = UiSchema.TaggedEnum({
  ClickedProject: { projectId: ProjectId },
  CreatedProject: { projectId: ProjectId },
  FailedCreate: { message: Schema.String },
  SubmittedNewProject: {},
  UpdatedName: { name: Schema.String },
});

export const ProjectListEvents = UiSchema.TaggedEnum({
  Opened: { projectId: ProjectId },
});

export const ProjectListNoDeps = Html.component({
  events: ProjectListEvents,
  message: ProjectListMessage,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
    name: Schema.String,
  }),
  name: "ProjectList",
  queries: { projects: { args: () => ({}), query: ListProjects } },
}).make({
  init: () => ({ error: null, name: "" }),
  update: {
    ClickedProject: ($, { projectId }) =>
      $.emit(ProjectListEvents.Opened({ projectId })),
    CreatedProject: ($, { projectId }) =>
      $.evolve({ error: null, name: "" }).emit(
        ProjectListEvents.Opened({ projectId })
      ),
    FailedCreate: ($, { message }) => $.evolve({ error: message }),
    SubmittedNewProject: ($) =>
      $.model.name.trim() === ""
        ? $.model
        : $.evolve({ error: null }).run(
            CreateProject.make({ name: $.model.name }).pipe(
              Command.match({
                onFailure: (error) =>
                  ProjectListMessage.FailedCreate({ message: error.message }),
                onSuccess: (snapshot) =>
                  ProjectListMessage.CreatedProject({
                    projectId: snapshot.project.id,
                  }),
              })
            )
          ),
    UpdatedName: ($, { name }) => $.evolve({ name }),
  },
  view: (h, model) =>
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
                    "No projects yet. Name a film below, or ask an agent to make one."
                  )
              : h.ul.children(
                  value.map((project) =>
                    h.li.key(project.id).children(
                      h.button
                        .attr("type", "button")
                        .class("project")
                        .on(
                          "click",
                          ProjectListMessage.ClickedProject({
                            projectId: project.id,
                          })
                        )
                        .children(
                          h.span(project.name),
                          h.span
                            .attr("class", "hint")
                            .children(` r${project.revision}`)
                        )
                    )
                  )
                ),
        }),
        h.form
          .attr("aria-label", "New project")
          .class("new-project")
          .on("submit", ProjectListMessage.SubmittedNewProject())
          .children(
            h.input
              .attrs({
                "aria-label": "Film name",
                autocomplete: "off",
                placeholder: "FILM NAME, FOR EXAMPLE LAAX 2026",
              })
              .value(model.name)
              .on("input", ({ value }) =>
                ProjectListMessage.UpdatedName({ name: value })
              ),
            h.button
              .attr("type", "submit")
              .disabled(model.name.trim() === "" || h.isRunning(CreateProject))
              .children("NEW PROJECT")
          ),
        model.error !== null &&
          h.p.attr("class", "alert").attr("role", "alert").children(model.error)
      ),
});

export const ProjectList = ProjectListNoDeps.pipe(
  Component.provide(ListProjects.layer),
  Component.provide(CreateProject.layer)
);
