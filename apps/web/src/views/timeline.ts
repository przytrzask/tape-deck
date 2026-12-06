import { clipRefId } from "@tape-deck/domain";
import type {
  ClipMediaStateValue,
  EditHistoryValue,
  ProjectValue,
  TimelineClipValue,
} from "@tape-deck/domain";
import { Option } from "effect";
import { Mount } from "effect/ui";
import type { Html } from "effect/ui/html";

import { Edits } from "../client/edit.js";
import { TrackWidth } from "../features/timeline/track-width.js";
import { EditorMessage } from "./editor-state.js";
import type {
  ClipPartValue,
  EditorMessageValue,
  EditorModelValue,
} from "./editor-state.js";
import { timecode } from "./stage-panel.js";
import { clipStarts, ownLookEdit } from "./timeline-model.js";

type H = Html.H<EditorMessageValue>;

export const clipName = (clip: TimelineClipValue) =>
  clip.source.file.replace(/\.[^.]+$/u, "");

export const clipTime = (us: number) => {
  const tenths = Math.max(0, Math.floor(us / 100_000));
  const seconds = Math.floor(tenths / 10);

  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}.${tenths % 10}`;
};

const percent = (us: number, spanUs: number) => `${(us / spanUs) * 100}%`;

const press =
  (timelineClipId: TimelineClipValue["id"], part: ClipPartValue) =>
  ({ button, x }: Html.PointerPayload) =>
    button === 0
      ? EditorMessage.PressedClip({ part, timelineClipId, x })
      : undefined;

const dragged = ({ x }: Html.PointerPayload) =>
  EditorMessage.DraggedClip({ x });

const released = ({ x }: Html.PointerPayload) =>
  EditorMessage.ReleasedClip({ x });

const CAPTURE = { capturePointer: true } as const;

const edge = (
  h: H,
  clip: TimelineClipValue,
  part: "in" | "out",
  label: string
) =>
  h.span
    .class("edge", part)
    .attr("role", "slider")
    .attr(
      "aria-label",
      `Trim the ${part === "in" ? "start" : "end"} of ${label}`
    )
    .attr("aria-valuenow", String(part === "in" ? clip.inUs : clip.outUs))
    .on("pointerdown", press(clip.id, part), CAPTURE)
    .on("pointermove", dragged)
    .on("pointerup", released)
    .on("pointercancel", EditorMessage.CancelledDrag());

const thumbnailOf = (
  media: readonly ClipMediaStateValue[],
  clip: TimelineClipValue
) => {
  const thumbnails =
    media.find((entry) => entry.clipId === clipRefId(clip.source))
      ?.thumbnails ?? [];

  return thumbnails[1] ?? thumbnails[0];
};

const clipView = (
  h: H,
  clip: TimelineClipValue,
  layout: {
    readonly position: number;
    readonly selected: boolean;
    readonly spanUs: number;
    readonly startUs: number;
    readonly thumbnail: string | undefined;
  }
) => {
  const name = clipName(clip);
  const label = `clip ${layout.position}`;
  const own = Option.isSome(clip.look);

  return h.li
    .key(clip.id)
    .class("tl-clip", layout.selected && "sel", own && "own")
    .style({
      backgroundImage:
        layout.thumbnail === undefined ? "" : `url("${layout.thumbnail}")`,
      left: percent(layout.startUs, layout.spanUs),
      width: percent(clip.outUs - clip.inUs, layout.spanUs),
    })
    .children(
      edge(h, clip, "in", label),
      h.button
        .attr("type", "button")
        .class("body")
        .attr("aria-pressed", layout.selected ? "true" : "false")
        .attr(
          "aria-label",
          `Clip ${layout.position}: ${name}${own ? " · OWN LOOK" : ""}`
        )
        .on("pointerdown", press(clip.id, "body"), CAPTURE)
        .on("pointermove", dragged)
        .on("pointerup", released)
        .on("pointercancel", EditorMessage.CancelledDrag())
        .on("click", EditorMessage.ClickedClip({ timelineClipId: clip.id }))
        .children(
          h.span.class("name").children(name),
          h.span
            .class("time")
            .children(`${clipTime(clip.inUs)}–${clipTime(clip.outUs)}`),
          own && h.i.class("tag").children("OWN LOOK")
        ),
      edge(h, clip, "out", label)
    );
};

const toolbar = (
  h: H,
  model: EditorModelValue,
  project: ProjectValue,
  history: EditHistoryValue
) => {
  const selected = project.clips.find((clip) => clip.id === model.selectedClip);

  const waiting = model.pending.length > 0;

  return h.div.class("tlbar").children(
    h.button
      .attr("type", "button")
      .attr("aria-keyshortcuts", "Meta+Z Control+Z")
      .disabled(history.undo === 0 && !waiting)
      .on("click", EditorMessage.PressedUndo())
      .children("↶ UNDO"),
    h.button
      .attr("type", "button")
      .attr("aria-keyshortcuts", "Shift+Meta+Z Shift+Control+Z")
      .disabled(history.redo === 0)
      .on("click", EditorMessage.PressedRedo())
      .children("↷ REDO"),
    h.button
      .attr("type", "button")
      .attr("aria-keyshortcuts", "S")
      .disabled(project.clips.length === 0)
      .on("click", EditorMessage.PressedSplit())
      .children("SPLIT AT PLAYHEAD · S"),
    selected !== undefined &&
      h.button
        .attr("type", "button")
        .class(Option.isSome(selected.look) ? "on" : "")
        .attr("aria-pressed", Option.isSome(selected.look) ? "true" : "false")
        .on(
          "click",
          EditorMessage.RequestedEdit({ edit: ownLookEdit(project, selected) })
        )
        .children("OWN LOOK"),
    selected !== undefined &&
      h.button
        .attr("type", "button")
        .attr("aria-label", `Remove ${clipName(selected)} from the timeline`)
        .on(
          "click",
          EditorMessage.RequestedEdit({
            edit: Edits.RemoveClip.make({ timelineClipId: selected.id }),
          })
        )
        .children("REMOVE CLIP"),
    h.span
      .class("hint grow")
      .children("DRAG CLIP EDGES TO TRIM · DRAG CLIPS TO REORDER"),
    h.span.class("tc").children(timecode(clipStarts(project).durationUs))
  );
};

export const timeline = (
  h: H,
  model: EditorModelValue,
  project: ProjectValue,
  media: readonly ClipMediaStateValue[],
  history: EditHistoryValue
) => {
  const { durationUs, starts } = clipStarts(project);

  const spanUs = Math.max(
    1,
    model.drag === null || model.trackWidth <= 0
      ? durationUs
      : model.drag.usPerPx * model.trackWidth
  );

  return h.section
    .attr("aria-label", "Timeline")
    .class("timeline")
    .children(
      toolbar(h, model, project, history),
      h.div.class("lane").children(
        h.span.class("name").children("VIDEO"),
        h.ol
          .attr("aria-label", "Video lane")
          .class("track")
          .onMount(
            TrackWidth().pipe(
              Mount.map((width) => EditorMessage.MeasuredTrack({ width }))
            )
          )
          .on("pointerdown", EditorMessage.ClickedTrack())
          .children(
            project.clips.map((clip, index) =>
              clipView(h, clip, {
                position: index + 1,
                selected: clip.id === model.selectedClip,
                spanUs,
                startUs: starts.get(clip.id) ?? 0,
                thumbnail: thumbnailOf(media, clip),
              })
            ),
            project.clips.length === 0 &&
              h.li
                .class("hint empty")
                .children("ADD CLIPS FROM THE FOOTAGE PANEL →"),
            durationUs > 0 &&
              h.li
                .class("playhead")
                .attr("aria-hidden", "true")
                .style({
                  left: percent(Math.min(model.playheadUs, durationUs), spanUs),
                })
          )
      )
    );
};
