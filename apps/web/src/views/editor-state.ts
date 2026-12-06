import {
  EffectId,
  ProjectSnapshot,
  ServerEvent,
  TimelineClipId,
  Transition,
} from "@tape-deck/domain";
import type { ProjectValue } from "@tape-deck/domain";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { Edit, applyEdit } from "../client/edit.js";
import { Quality, Seek, StageEvent } from "../features/stage/engine-stage.js";

export const ClipPart = Schema.Literals(["in", "out", "body"]);

export type ClipPartValue = typeof ClipPart.Type;

export const Drag = Schema.Struct({
  moved: Schema.Boolean,
  part: ClipPart,
  startX: Schema.Finite,
  timelineClipId: TimelineClipId,
  usPerPx: Schema.Finite,
});

export type DragValue = typeof Drag.Type;

export const TrimSide = Schema.Literals(["in", "out"]);

export const EditorMessage = UiSchema.TaggedEnum({
  CancelledDrag: {},
  ChangedQuality: { quality: Quality },
  ClickedBack: {},
  ClickedChip: { uid: Schema.Int },
  ClickedClip: { timelineClipId: TimelineClipId },
  ClickedCut: { timelineClipId: TimelineClipId },
  ClosedCutMenu: {},
  ClickedPlay: {},
  ClickedTrack: {},
  DraggedClip: { x: Schema.Finite },
  MeasuredTrack: { width: Schema.Finite },
  PressedClip: {
    part: ClipPart,
    timelineClipId: TimelineClipId,
    x: Schema.Finite,
  },
  PressedRedo: {},
  PressedSplit: {},
  PressedTrim: { side: TrimSide },
  PressedUndo: {},
  ReleasedClip: { x: Schema.Finite },
  DismissedError: {},
  FailedEdit: { message: Schema.String },
  FailedLoad: { message: Schema.String },
  HoveredEffect: { effectId: Schema.NullOr(EffectId) },
  LoadedProject: { snapshot: ProjectSnapshot },
  MovedParam: { key: Schema.String, uid: Schema.Int, value: Schema.Finite },
  PickedTransition: {
    timelineClipId: TimelineClipId,
    transition: Schema.NullOr(Transition),
  },
  ReceivedServerEvent: { event: ServerEvent },
  ReceivedStage: { event: StageEvent },
  RequestedEdit: { edit: Edit },
  SavedEdit: { snapshot: ProjectSnapshot },
  ScrubbedTo: { atUs: Schema.Finite },
  UpdatedFilter: { text: Schema.String },
  UpdatedOverlaySearch: { text: Schema.String },
});

export type EditorMessageValue = typeof EditorMessage.Type;

export const EditorEvents = UiSchema.TaggedEnum({ Closed: {} });

export const StageStats = Schema.Struct({
  fps: Schema.Finite,
  height: Schema.Int,
  ms: Schema.Finite,
  width: Schema.Int,
});

export const EditorModel = Schema.Struct({
  cutMenu: Schema.NullOr(TimelineClipId),
  drafts: Schema.Array(Edit),
  drag: Schema.NullOr(Drag),
  error: Schema.NullOr(Schema.String),
  filter: Schema.String,
  hover: Schema.NullOr(EffectId),
  notice: Schema.NullOr(Schema.String),
  overlaySearch: Schema.String,
  overlaySerial: Schema.Int,
  pending: Schema.Array(Edit),
  playheadUs: Schema.Finite,
  playing: Schema.Boolean,
  quality: Quality,
  seek: Seek,
  selected: Schema.NullOr(Schema.Int),
  selectedClip: Schema.NullOr(TimelineClipId),
  server: Schema.NullOr(ProjectSnapshot),
  stage: Schema.Literals(["starting", "running", "lost"]),
  stageMessage: Schema.String,
  stats: Schema.NullOr(StageStats),
  trackWidth: Schema.Finite,
});

export type EditorModelValue = typeof EditorModel.Type;

export const initialEditor: EditorModelValue = {
  cutMenu: null,
  drafts: [],
  drag: null,
  error: null,
  filter: "",
  hover: null,
  notice: null,
  overlaySearch: "",
  overlaySerial: 0,
  pending: [],
  playheadUs: 0,
  playing: false,
  quality: "NORMAL",
  seek: { atUs: 0, serial: 0 },
  selected: null,
  selectedClip: null,
  server: null,
  stage: "starting",
  stageMessage: "",
  stats: null,
  trackWidth: 0,
};

const applied = (
  model: EditorModelValue,
  withDrafts: boolean
): ProjectValue | undefined => {
  if (model.server === null) {
    return undefined;
  }

  let { project } = model.server;

  for (const edit of withDrafts
    ? [...model.pending, ...model.drafts]
    : model.pending) {
    project = applyEdit(project, edit);
  }

  return project;
};

export const localProject = (model: EditorModelValue) => applied(model, true);

export const savedOrPending = (model: EditorModelValue) =>
  applied(model, false);
