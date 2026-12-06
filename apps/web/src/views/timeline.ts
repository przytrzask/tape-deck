import { clipRefId } from "@tape-deck/domain";
import type {
  ClipMediaStateValue,
  EditHistoryValue,
  MusicPreviewValue,
  ProjectValue,
  TimelineClipValue,
  TransitionValue,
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
import { clipTime, timecode } from "./stage-panel.js";
import { clipStarts, ownLookEdit } from "./timeline-model.js";
import { titlesLane } from "./titles-lane.js";

type H = Html.H<EditorMessageValue>;

export const clipName = (clip: TimelineClipValue) =>
  clip.source.file.replace(/\.[^.]+$/u, "");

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
  layout: { readonly dragging: boolean; readonly label: string }
) =>
  h.span
    .class("edge", part, layout.dragging && "drag")
    .attr("role", "slider")
    .attr("title", `Drag to trim the ${part === "in" ? "start" : "end"}`)
    .attr(
      "aria-label",
      `Trim the ${part === "in" ? "start" : "end"} of ${layout.label}`
    )
    .attr("aria-valuenow", String(part === "in" ? clip.inUs : clip.outUs))
    .on("pointerdown", press(clip.id, part), CAPTURE)
    .on("pointermove", dragged)
    .on("pointerup", released)
    .on("pointercancel", EditorMessage.CancelledDrag())
    .children(h.i.class("grip").attr("aria-hidden", "true"));

const trimLabel = (
  h: H,
  clip: TimelineClipValue,
  layout: {
    readonly part: "in" | "out";
    readonly spanUs: number;
    readonly startUs: number;
  }
) => {
  const atUs =
    layout.part === "in"
      ? layout.startUs
      : layout.startUs + clip.outUs - clip.inUs;

  const side = atUs > layout.spanUs / 2 ? "left" : "right";

  return h.li
    .key("trim-label")
    .class("trim-label", side, layout.part)
    .attr("role", "status")
    .attr("aria-label", "Trim")
    .style({ left: percent(atUs, layout.spanUs) })
    .children(
      h.span
        .class(layout.part === "in" && "on")
        .children(`IN ${clipTime(clip.inUs)}`),
      h.span
        .class(layout.part === "out" && "on")
        .children(`OUT ${clipTime(clip.outUs)}`),
      h.span.children(`LEN ${clipTime(clip.outUs - clip.inUs)}`)
    );
};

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
    readonly dragging: "in" | "out" | null;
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
    .class(
      "tl-clip",
      layout.selected && "sel",
      own && "own",
      layout.dragging !== null && "trimming"
    )
    .style({
      backgroundImage:
        layout.thumbnail === undefined ? "" : `url("${layout.thumbnail}")`,
      left: percent(layout.startUs, layout.spanUs),
      width: percent(clip.outUs - clip.inUs, layout.spanUs),
    })
    .children(
      edge(h, clip, "in", { dragging: layout.dragging === "in", label }),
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
      edge(h, clip, "out", { dragging: layout.dragging === "out", label })
    );
};

export const TRANSITION_NAMES: Readonly<Record<TransitionValue, string>> = {
  CUT: "CUT",
  FADE: "FADE TO BLACK",
  STATIC: "STATIC",
  TRACKING_GLITCH: "TRACKING GLITCH",
};

const TRANSITION_MARKS: Readonly<Record<TransitionValue, string>> = {
  CUT: "│",
  FADE: "◐",
  STATIC: "▒",
  TRACKING_GLITCH: "≋",
};

const TRANSITION_ORDER: readonly TransitionValue[] = [
  "CUT",
  "FADE",
  "TRACKING_GLITCH",
  "STATIC",
];

const cutMenu = (h: H, clip: TimelineClipValue, filmDefault: TransitionValue) =>
  h.div
    .class("cut-menu")
    .attr("role", "menu")
    .attr("aria-label", `Transition after ${clipName(clip)}`)
    .children(
      h.button
        .attr("type", "button")
        .attr("role", "menuitemradio")
        .attr(
          "aria-checked",
          Option.isNone(clip.transitionToNext) ? "true" : "false"
        )
        .on(
          "click",
          EditorMessage.PickedTransition({
            timelineClipId: clip.id,
            transition: null,
          })
        )
        .children(`FILM DEFAULT · ${TRANSITION_NAMES[filmDefault]}`),
      TRANSITION_ORDER.map((transition) =>
        h.button
          .key(transition)
          .attr("type", "button")
          .attr("role", "menuitemradio")
          .attr(
            "aria-checked",
            Option.getOrUndefined(clip.transitionToNext) === transition
              ? "true"
              : "false"
          )
          .on(
            "click",
            EditorMessage.PickedTransition({
              timelineClipId: clip.id,
              transition,
            })
          )
          .children(
            `${TRANSITION_MARKS[transition]} ${TRANSITION_NAMES[transition]}`
          )
      )
    );

const cutView = (
  h: H,
  clip: TimelineClipValue,
  layout: {
    readonly atUs: number;
    readonly filmDefault: TransitionValue;
    readonly open: boolean;
    readonly position: number;
    readonly spanUs: number;
  }
) => {
  const transition = Option.getOrElse(
    clip.transitionToNext,
    () => layout.filmDefault
  );

  const own = Option.isSome(clip.transitionToNext);

  return h.li
    .key(`cut-${clip.id}`)
    .class("cut", own && "own", layout.open && "open")
    .style({ left: percent(layout.atUs, layout.spanUs) })
    .children(
      h.button
        .attr("type", "button")
        .attr("aria-haspopup", "menu")
        .attr("aria-expanded", layout.open ? "true" : "false")
        .attr(
          "aria-label",
          `Cut after clip ${layout.position}: ${TRANSITION_NAMES[transition]}${own ? "" : " (film default)"}`
        )
        .attr("title", TRANSITION_NAMES[transition])
        .on("click", EditorMessage.ClickedCut({ timelineClipId: clip.id }))
        .children(TRANSITION_MARKS[transition]),
      layout.open && cutMenu(h, clip, layout.filmDefault)
    );
};

const musicLane = (
  h: H,
  project: ProjectValue,
  music: MusicPreviewValue | undefined,
  filmUs: number
) => {
  const chosen = Option.getOrUndefined(project.music);
  const soundLevel = `CLIP SOUND ${Math.round(project.clipSound * 100)} %`;

  if (chosen === undefined || filmUs <= 0) {
    return h.div.class("lane music").children(
      h.span.class("name").children("MUSIC"),
      h.div
        .class("track")
        .attr("aria-label", "Music lane")
        .children(
          h.span
            .class("hint empty")
            .children(
              `NO MUSIC · ${soundLevel} · PICK A TRACK IN THE MUSIC PANEL →`
            )
        )
    );
  }

  const title = music?.title ?? chosen.assetId;
  const lengthUs = music?.durationUs ?? filmUs;
  const playsUs = Math.min(lengthUs, filmUs);
  const preparing = music?.preview === "preparing" ? " · PREPARING" : "";

  return h.div.class("lane music").children(
    h.span.class("name").children("MUSIC"),
    h.div
      .class("track")
      .attr("aria-label", "Music lane")
      .children(
        h.span
          .class("music-clip")
          .attr(
            "aria-label",
            `Music: ${title} at ${Math.round(chosen.gain * 100)} %`
          )
          .style({ width: percent(playsUs, filmUs) })
          .children(
            h.span
              .class("name")
              .children(
                `${title} · ${Math.round(chosen.gain * 100)} % · ${soundLevel}${preparing}`
              ),
            h.span.class("fade").attr("aria-hidden", "true")
          )
      )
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
    h.button
      .attr("type", "button")
      .attr("aria-keyshortcuts", "[")
      .attr(
        "title",
        "Trim the start of the clip under the playhead to the playhead · ["
      )
      .disabled(project.clips.length === 0)
      .on("click", EditorMessage.PressedTrim({ side: "in" }))
      .children("[ TRIM START"),
    h.button
      .attr("type", "button")
      .attr("aria-keyshortcuts", "]")
      .attr(
        "title",
        "Trim the end of the clip under the playhead to the playhead · ]"
      )
      .disabled(project.clips.length === 0)
      .on("click", EditorMessage.PressedTrim({ side: "out" }))
      .children("TRIM END ]"),
    h.button
      .attr("type", "button")
      .attr("aria-keyshortcuts", "T")
      .attr("title", "Add a 3 s title at the playhead · T")
      .disabled(project.clips.length === 0)
      .on("click", EditorMessage.PressedAddTitle())
      .children("+ TITLE · T"),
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
    model.notice === null
      ? h.span
          .class("hint grow")
          .children(
            "DRAG CLIP EDGES TO TRIM · DRAG CLIPS TO REORDER · DRAG TITLES TO MOVE"
          )
      : h.span
          .class("hint grow notice")
          .attr("role", "status")
          .children(model.notice),
    h.span.class("tc").children(timecode(clipStarts(project).durationUs))
  );
};

const trimming = (model: EditorModelValue, clip: TimelineClipValue) =>
  model.drag !== null &&
  model.drag.timelineClipId === clip.id &&
  model.drag.part !== "body"
    ? model.drag.part
    : null;

const trimmedClip = (model: EditorModelValue, project: ProjectValue) => {
  const clip = project.clips.find((each) => trimming(model, each) !== null);

  const part = clip === undefined ? null : trimming(model, clip);

  return clip === undefined || part === null ? undefined : { clip, part };
};

export const timeline = (
  h: H,
  model: EditorModelValue,
  project: ProjectValue,
  media: readonly ClipMediaStateValue[],
  history: EditHistoryValue,
  music: MusicPreviewValue | undefined
) => {
  const { durationUs, starts } = clipStarts(project);
  const trimmed = trimmedClip(model, project);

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
        h.div.class("lanebox").children(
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
                  dragging: trimming(model, clip),
                  position: index + 1,
                  selected: clip.id === model.selectedClip,
                  spanUs,
                  startUs: starts.get(clip.id) ?? 0,
                  thumbnail: thumbnailOf(media, clip),
                })
              ),
              trimmed !== undefined &&
                trimLabel(h, trimmed.clip, {
                  part: trimmed.part,
                  spanUs,
                  startUs: starts.get(trimmed.clip.id) ?? 0,
                }),
              project.clips.length === 0 &&
                h.li
                  .class("hint empty")
                  .children("ADD CLIPS FROM THE FOOTAGE PANEL →"),
              durationUs > 0 &&
                h.li
                  .class("playhead")
                  .attr("aria-hidden", "true")
                  .style({
                    left: percent(
                      Math.min(model.playheadUs, durationUs),
                      spanUs
                    ),
                  })
            ),
          project.clips.length > 1 &&
            h.ol
              .class("cuts")
              .attr("aria-label", "Cuts")
              .children(
                project.clips.slice(0, -1).map((clip, index) => {
                  const next = project.clips[index + 1];

                  return cutView(h, clip, {
                    atUs: next === undefined ? 0 : (starts.get(next.id) ?? 0),
                    filmDefault: project.defaultTransition,
                    open: model.cutMenu === clip.id,
                    position: index + 1,
                    spanUs,
                  });
                })
              )
        )
      ),
      titlesLane(h, model, project, { filmUs: durationUs, spanUs }),
      musicLane(h, project, music, durationUs)
    );
};
