import type {
  MusicPreviewValue,
  MusicSummaryValue,
  ProjectValue,
} from "@tape-deck/domain";
import { Option } from "effect";
import type { Html } from "effect/ui/html";

import { Edits } from "../client/edit.js";
import { EditorMessage } from "./editor-state.js";
import type { EditorMessageValue } from "./editor-state.js";
import { timecode } from "./stage-panel.js";

type H = Html.H<EditorMessageValue>;

export interface MusicList {
  readonly list: readonly MusicSummaryValue[];
  readonly note: string | null;
}

const NONE = "";

const percentOf = (gain: number) => `${Math.round(gain * 100)} %`;

const stateNote = (music: MusicPreviewValue | undefined) => {
  if (music === undefined) {
    return null;
  }

  if (music.preview === "preparing") {
    return "PREPARING THE PREVIEW COPY…";
  }

  return music.preview === "none" ? "PREVIEW COPY NOT READY" : null;
};

export const musicPanel = (
  h: H,
  project: ProjectValue,
  music: MusicPreviewValue | undefined,
  tracks: MusicList
) => {
  const chosen = Option.getOrUndefined(project.music);
  const known = new Set(tracks.list.map((track) => track.id));
  const note = stateNote(music);

  return h.section.attr("aria-label", "Music").children(
    h.h2.class("hdr").children(h.span("MUSIC"), h.span("ONE TRACK")),
    h.div.class("param").children(
      h.label.attr("for", "music-track").class("lab").children(h.span("TRACK")),
      h.select
        .attr("id", "music-track")
        .value(chosen?.assetId ?? NONE)
        .on("change", ({ value }) => {
          const track = tracks.list.find((each) => each.id === value);

          return EditorMessage.RequestedEdit({
            edit: Edits.SetMusic.make({
              assetId: track?.id ?? null,
              gain: null,
            }),
          });
        })
        .children(
          h.option.key("none").attr("value", NONE).children("NO MUSIC"),
          chosen !== undefined &&
            !known.has(chosen.assetId) &&
            h.option
              .key(chosen.assetId)
              .attr("value", chosen.assetId)
              .children(music?.title ?? chosen.assetId),
          tracks.list.map((track) =>
            h.option
              .key(track.id)
              .attr("value", track.id)
              .children(`${track.title} · ${timecode(track.durationUs)}`)
          )
        )
    ),
    chosen !== undefined &&
      h.div.class("param").children(
        h.label
          .attr("for", "music-level")
          .class("lab")
          .children(
            h.span("MUSIC LEVEL"),
            h.span.class("v").children(percentOf(chosen.gain))
          ),
        h.input
          .attr("id", "music-level")
          .attrs({ max: "2", min: "0", step: "0.05", type: "range" })
          .value(String(chosen.gain))
          .on("change", ({ value }) =>
            EditorMessage.RequestedEdit({
              edit: Edits.SetMusic.make({
                assetId: chosen.assetId,
                gain: Number(value),
              }),
            })
          )
      ),
    note !== null && h.p.class("hint").attr("role", "status").children(note),
    tracks.note !== null && h.p.class("hint").children(tracks.note)
  );
};
