import { ProjectId } from "@tape-deck/domain";
import { Schema } from "effect";
import { Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { ShowProjectInUrl } from "./client/location.js";
import { Editor } from "./views/editor.js";
import { ProjectList } from "./views/project-list.js";

const AppMessage = UiSchema.TaggedEnum({
  ClosedEditor: {},
  OpenedProject: { projectId: ProjectId },
});

export const AppNoDeps = Html.component({
  message: AppMessage,
  model: Schema.Struct({ open: Schema.NullOr(ProjectId) }),
  name: "App",
  props: Schema.Struct({ initial: Schema.NullOr(ProjectId) }),
}).make({
  init: ($) => ({ open: $.props.initial }),
  update: {
    ClosedEditor: ($) =>
      $.evolve({ open: null }).run(ShowProjectInUrl.make({ projectId: null })),
    OpenedProject: ($, { projectId }) =>
      $.evolve({ open: projectId }).run(ShowProjectInUrl.make({ projectId })),
  },
  view: (h, model) =>
    model.open === null
      ? h.div.class("shell").children(
          h.header
            .class("masthead")
            .children(
              h.h1.class("title").children("TAPE DECK"),
              h.span.class("rec").children("● REC")
            ),
          h.main.children(
            ProjectList(h, {
              onEmit: {
                Opened: ({ projectId }) =>
                  AppMessage.OpenedProject({ projectId }),
              },
              props: {},
            })
          )
        )
      : Editor(h, {
          key: model.open,
          onEmit: { Closed: () => AppMessage.ClosedEditor() },
          props: { projectId: model.open },
        }),
});

export const App = AppNoDeps.pipe(Component.provide(ShowProjectInUrl.layer));
