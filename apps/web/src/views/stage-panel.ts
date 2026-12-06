import { clipRefId } from "@tape-deck/domain";
import type { ClipMediaStateValue, ProjectValue } from "@tape-deck/domain";
import type { Html } from "effect/ui/html";

import { Edits } from "../client/edit.js";
import { QUALITY_EDGE } from "../features/stage/engine-stage.js";
import { EditorMessage } from "./editor-state.js";
import type { EditorMessageValue, EditorModelValue } from "./editor-state.js";

type H = Html.H<EditorMessageValue>;

export const timecode = (us: number) => {
  const seconds = Math.max(0, Math.floor(us / 1_000_000));
  const minutes = Math.floor(seconds / 60);

  return `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
};

export const transport = (h: H, model: EditorModelValue, durationUs: number) =>
  h.div.class("transport").children(
    h.button
      .attr("type", "button")
      .disabled(durationUs === 0)
      .on("click", EditorMessage.ClickedPlay())
      .children(model.playing ? "PAUSE" : "PLAY"),
    h.input
      .attrs({
        "aria-label": "Playhead",
        max: String(Math.max(0, durationUs)),
        min: "0",
        step: "1000",
        type: "range",
      })
      .class("scrub")
      .value(String(Math.round(model.playheadUs)))
      .on("input", ({ value }) =>
        EditorMessage.ScrubbedTo({ atUs: Number(value) })
      ),
    h.span
      .class("tc")
      .children(`${timecode(model.playheadUs)} / ${timecode(durationUs)}`),
    h.select
      .attr("aria-label", "Preview quality")
      .value(model.quality)
      .on("change", ({ value }) =>
        EditorMessage.ChangedQuality({
          quality: value === "LIGHT" ? "LIGHT" : "NORMAL",
        })
      )
      .children(
        h.option
          .attr("value", "LIGHT")
          .children(`LIGHT · ${QUALITY_EDGE.LIGHT}`),
        h.option
          .attr("value", "NORMAL")
          .children(`NORMAL · ${QUALITY_EDGE.NORMAL}`)
      )
  );

const previewLabel = (media: ClipMediaStateValue | undefined) => {
  if (media === undefined || media.preview === "none") {
    return "NO PREVIEW";
  }

  return media.preview === "ready" ? "" : "PREPARING…";
};

export const timelineStrip = (
  h: H,
  project: ProjectValue,
  media: readonly ClipMediaStateValue[]
) => {
  const byClip = new Map(media.map((entry) => [entry.clipId, entry]));

  return h.ol
    .attr("aria-label", "Timeline")
    .class("strip")
    .children(
      project.clips.map((clip) => {
        const state = byClip.get(clipRefId(clip.source));
        const note = previewLabel(state);

        return h.li
          .key(clip.id)
          .class("tclip")
          .children(
            h.span.class("name").children(clip.source.file),
            h.span
              .class("hint")
              .children(
                `${timecode(clip.outUs - clip.inUs)}${note === "" ? "" : ` · ${note}`}`
              ),
            h.button
              .attr("type", "button")
              .class("x")
              .attr(
                "aria-label",
                `Remove ${clip.source.file} from the timeline`
              )
              .on(
                "click",
                EditorMessage.RequestedEdit({
                  edit: Edits.RemoveClip.make({ timelineClipId: clip.id }),
                })
              )
              .children("×")
          );
      })
    );
};
