import {
  MAX_TITLE_CHARS,
  Micros,
  TitleFont,
  TitleLayer,
  TitlePosition,
  TitleSize,
  TitleStyle,
} from "@tape-deck/domain";
import type { ProjectValue, TitleValue } from "@tape-deck/domain";
import { Schema } from "effect";
import { Html } from "effect/ui/html";

import { Edits } from "../client/edit.js";
import type { EditValue } from "../client/edit.js";
import { EditorMessage } from "./editor-state.js";
import type { EditorMessageValue, EditorModelValue } from "./editor-state.js";
import { clipTime } from "./stage-panel.js";

type H = Html.H<EditorMessageValue>;

export const TitleTextField = Html.ref("TitleText", "textarea");

const edit = (value: EditValue) => EditorMessage.RequestedEdit({ edit: value });

const STYLE_NAMES: Readonly<Record<TitleValue["style"], string>> = {
  FLICKER: "FLICKER · BAD TAPE, THEN HOLDS",
  LETTER: "LETTER · ONE BY ONE",
  LINE: "LINE · SLIDES UP",
  TYPEWRITER: "TYPEWRITER · WITH CURSOR",
  WORD: "WORD · ONE AT A TIME",
};

const FONT_NAMES: Readonly<Record<TitleValue["font"], string>> = {
  CAMCORDER: "CAMCORDER · VT323",
  SANS: "SANS · INTER",
};

const SIZE_NAMES: Readonly<Record<TitleValue["size"], string>> = {
  L: "LARGE",
  M: "MEDIUM",
  S: "SMALL",
};

const POSITION_NAMES: Readonly<Record<TitleValue["position"], string>> = {
  BOTTOM: "BOTTOM",
  CENTRE: "CENTRE",
  TOP: "TOP",
};

const LAYER_NAMES: Readonly<Record<TitleValue["layer"], string>> = {
  OVER: "OVER · CLEAN, ON TOP OF THE LOOK",
  UNDER: "UNDER · THE TAPE LOOK WORKS ON IT",
};

const choose = <A extends string>(
  h: H,
  setting: {
    readonly id: string;
    readonly label: string;
    readonly names: Readonly<Record<A, string>>;
    readonly pick: (value: A) => EditValue;
    readonly schema: Schema.Codec<A, string>;
    readonly value: A;
  }
) => {
  const options = Object.keys(setting.names).filter(Schema.is(setting.schema));

  return h.div.class("param").children(
    h.label
      .attr("for", setting.id)
      .class("lab")
      .children(h.span(setting.label)),
    h.select
      .attr("id", setting.id)
      .value(setting.value)
      .on("change", ({ value }) =>
        Schema.is(setting.schema)(value) ? edit(setting.pick(value)) : undefined
      )
      .children(
        options.map((option) =>
          h.option
            .key(option)
            .attr("value", option)
            .children(setting.names[option])
        )
      )
  );
};

const seconds = (us: number) => `${(us / 1_000_000).toFixed(1)} S`;

const animation = (h: H, title: TitleValue, which: "inUs" | "outUs") => {
  const id = `title-${which}`;

  return h.div.class("param").children(
    h.label
      .attr("for", id)
      .class("lab")
      .children(
        h.span(which === "inUs" ? "COMES IN" : "GOES OUT"),
        h.span.class("v").children(seconds(title[which]))
      ),
    h.input
      .attr("id", id)
      .attrs({ max: "3", min: "0", step: "0.1", type: "range" })
      .value(String(title[which] / 1_000_000))
      .on("change", ({ value }) =>
        edit(
          Edits.UpdateTitle.make({
            ...(which === "inUs"
              ? { inUs: Micros.make(Math.round(Number(value) * 1_000_000)) }
              : { outUs: Micros.make(Math.round(Number(value) * 1_000_000)) }),
            titleId: title.id,
          })
        )
      )
  );
};

const panelFor = (
  h: H,
  model: EditorModelValue,
  project: ProjectValue,
  title: TitleValue
) => {
  const position = project.titles.indexOf(title) + 1;

  const text =
    model.titleText?.titleId === title.id ? model.titleText.text : title.text;

  const update = (
    fields: Omit<typeof Edits.UpdateTitle.Type, "_tag" | "titleId">
  ) => Edits.UpdateTitle.make({ ...fields, titleId: title.id });

  return h.section.attr("aria-label", "Title").children(
    h.h2
      .class("hdr")
      .children(
        h.span(`TITLE ${position}`),
        h.span(`${clipTime(title.startUs)}–${clipTime(title.endUs)}`)
      ),
    h.div.class("param").children(
      h.label
        .attr("for", "title-text")
        .class("lab")
        .children(
          h.span("TEXT"),
          h.span.class("v").children("ENTER = NEW LINE")
        ),
      h.textarea
        .ref(TitleTextField)
        .attr("id", "title-text")
        .class("title-text")
        .attrs({
          "aria-label": "Title text",
          maxlength: String(MAX_TITLE_CHARS),
          rows: "3",
          spellcheck: "false",
        })
        .value(text)
        .on("input", ({ value }) =>
          EditorMessage.TypedTitle({ text: value, titleId: title.id })
        )
        .on("change", ({ value }) =>
          EditorMessage.CommittedTitleText({ text: value, titleId: title.id })
        )
    ),
    text.trim() === "" &&
      h.p
        .class("hint notice")
        .attr("role", "status")
        .children("A TITLE NEEDS SOME TEXT"),
    choose(h, {
      id: "title-style",
      label: "STYLE",
      names: STYLE_NAMES,
      pick: (style) => update({ style }),
      schema: TitleStyle,
      value: title.style,
    }),
    choose(h, {
      id: "title-font",
      label: "FONT",
      names: FONT_NAMES,
      pick: (font) => update({ font }),
      schema: TitleFont,
      value: title.font,
    }),
    choose(h, {
      id: "title-size",
      label: "SIZE",
      names: SIZE_NAMES,
      pick: (size) => update({ size }),
      schema: TitleSize,
      value: title.size,
    }),
    choose(h, {
      id: "title-position",
      label: "POSITION",
      names: POSITION_NAMES,
      pick: (where) => update({ position: where }),
      schema: TitlePosition,
      value: title.position,
    }),
    choose(h, {
      id: "title-layer",
      label: "LAYER",
      names: LAYER_NAMES,
      pick: (layer) => update({ layer }),
      schema: TitleLayer,
      value: title.layer,
    }),
    animation(h, title, "inUs"),
    animation(h, title, "outUs"),
    h.div.class("param").children(
      h.button
        .attr("type", "button")
        .attr("aria-label", `Remove title ${position}`)
        .on("click", edit(Edits.RemoveTitle.make({ titleId: title.id })))
        .children("REMOVE TITLE")
    )
  );
};

export const titlePanel = (
  h: H,
  model: EditorModelValue,
  project: ProjectValue
) => {
  const title = project.titles.find((each) => each.id === model.selectedTitle);

  return title === undefined ? undefined : panelFor(h, model, project, title);
};
