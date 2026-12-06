import type { ProjectValue, TitleValue } from "@tape-deck/domain";
import type { Html } from "effect/ui/html";

import { EditorMessage } from "./editor-state.js";
import type { EditorMessageValue, EditorModelValue } from "./editor-state.js";
import { clipTime } from "./stage-panel.js";
import { titleLabel } from "./title-model.js";

type H = Html.H<EditorMessageValue>;

type TitlePart = "in" | "out" | "body";

const percent = (us: number, spanUs: number) => `${(us / spanUs) * 100}%`;

const CAPTURE = { capturePointer: true } as const;

const press =
  (title: TitleValue, part: TitlePart) =>
  ({ button, x }: Html.PointerPayload) =>
    button === 0
      ? EditorMessage.PressedTitle({ part, titleId: title.id, x })
      : undefined;

const dragged = ({ x }: Html.PointerPayload) =>
  EditorMessage.DraggedTitle({ x });

const released = ({ x }: Html.PointerPayload) =>
  EditorMessage.ReleasedTitle({ x });

const edge = (
  h: H,
  title: TitleValue,
  part: "in" | "out",
  layout: { readonly dragging: boolean; readonly label: string }
) =>
  h.span
    .class("edge", part, layout.dragging && "drag")
    .attr("role", "slider")
    .attr(
      "title",
      `Drag to change where the title ${part === "in" ? "starts" : "ends"}`
    )
    .attr(
      "aria-label",
      `Trim the ${part === "in" ? "start" : "end"} of ${layout.label}`
    )
    .attr("aria-valuenow", String(part === "in" ? title.startUs : title.endUs))
    .on("pointerdown", press(title, part), CAPTURE)
    .on("pointermove", dragged)
    .on("pointerup", released)
    .on("pointercancel", EditorMessage.CancelledTitleDrag())
    .children(h.i.class("grip").attr("aria-hidden", "true"));

const dragLabel = (
  h: H,
  title: TitleValue,
  layout: { readonly part: TitlePart; readonly spanUs: number }
) => {
  const atUs = layout.part === "out" ? title.endUs : title.startUs;
  const side = atUs > layout.spanUs / 2 ? "left" : "right";

  return h.li
    .key("title-label")
    .class("trim-label", side, layout.part === "out" ? "out" : "in")
    .attr("role", "status")
    .attr("aria-label", "Title time")
    .style({ left: percent(atUs, layout.spanUs) })
    .children(
      h.span
        .class(layout.part !== "out" && "on")
        .children(`IN ${clipTime(title.startUs)}`),
      h.span
        .class(layout.part !== "in" && "on")
        .children(`OUT ${clipTime(title.endUs)}`),
      h.span.children(`LEN ${clipTime(title.endUs - title.startUs)}`)
    );
};

const titleView = (
  h: H,
  title: TitleValue,
  layout: {
    readonly dragging: TitlePart | null;
    readonly filmUs: number;
    readonly position: number;
    readonly selected: boolean;
    readonly spanUs: number;
  }
) => {
  const label = `title ${layout.position}`;
  const text = titleLabel(title);
  const pastEnd = title.endUs > layout.filmUs;

  return h.li
    .key(title.id)
    .class(
      "tl-clip",
      "tl-title",
      layout.selected && "sel",
      layout.dragging !== null && layout.dragging !== "body" && "trimming",
      pastEnd && "past"
    )
    .style({
      left: percent(title.startUs, layout.spanUs),
      width: percent(title.endUs - title.startUs, layout.spanUs),
    })
    .children(
      edge(h, title, "in", { dragging: layout.dragging === "in", label }),
      h.button
        .attr("type", "button")
        .class("body")
        .attr("aria-pressed", layout.selected ? "true" : "false")
        .attr(
          "aria-label",
          `Title ${layout.position}: ${text} · ${title.style} · ${title.layer}`
        )
        .on("pointerdown", press(title, "body"), CAPTURE)
        .on("pointermove", dragged)
        .on("pointerup", released)
        .on("pointercancel", EditorMessage.CancelledTitleDrag())
        .on("click", EditorMessage.ClickedTitle({ titleId: title.id }))
        .children(
          h.span.class("name").children(text),
          h.span
            .class("time")
            .children(
              `${title.style} · ${title.layer}${pastEnd ? " · PAST THE FILM'S END" : ""}`
            )
        ),
      edge(h, title, "out", { dragging: layout.dragging === "out", label })
    );
};

export const titlesLane = (
  h: H,
  model: EditorModelValue,
  project: ProjectValue,
  layout: { readonly filmUs: number; readonly spanUs: number }
) => {
  const drag = model.titleDrag;

  const moving =
    drag === null || !drag.moved
      ? undefined
      : project.titles.find((title) => title.id === drag.titleId);

  return h.div.class("lane titles").children(
    h.span.class("name").children("TITLES"),
    h.ol
      .attr("aria-label", "Titles lane")
      .class("track")
      .on("pointerdown", EditorMessage.ClickedTitleTrack())
      .children(
        project.titles.map((title, index) =>
          titleView(h, title, {
            dragging: drag?.titleId === title.id ? drag.part : null,
            filmUs: layout.filmUs,
            position: index + 1,
            selected: title.id === model.selectedTitle,
            spanUs: layout.spanUs,
          })
        ),
        moving !== undefined &&
          drag !== null &&
          dragLabel(h, moving, { part: drag.part, spanUs: layout.spanUs }),
        project.titles.length === 0 &&
          h.li
            .class("hint empty")
            .children(
              layout.filmUs > 0
                ? "NO TITLES · PRESS T OR + TITLE TO ADD ONE AT THE PLAYHEAD"
                : "NO TITLES"
            ),
        layout.filmUs > 0 &&
          h.li
            .class("playhead")
            .attr("aria-hidden", "true")
            .style({
              left: percent(
                Math.min(model.playheadUs, layout.filmUs),
                layout.spanUs
              ),
            })
      )
  );
};
