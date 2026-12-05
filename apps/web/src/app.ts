import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { ProjectList } from "./views/project-list.js";

export const App = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({}),
  name: "App",
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    h.div
      .attr("class", "shell")
      .children(
        h.header
          .attr("class", "masthead")
          .children(
            h.h1.attr("class", "title").children("TAPE DECK"),
            h.span.attr("class", "rec").children("● REC")
          ),
        h.main.children(ProjectList(h, {}))
      ),
});
