import { EffectId, ProjectSnapshot, ServerEvent } from "@tape-deck/domain";
import type { ProjectValue } from "@tape-deck/domain";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { Edit, applyEdit } from "../client/edit.js";
import { Quality, Seek, StageEvent } from "../features/stage/engine-stage.js";

export const EditorMessage = UiSchema.TaggedEnum({
  ChangedQuality: { quality: Quality },
  ClickedBack: {},
  ClickedChip: { uid: Schema.Int },
  ClickedPlay: {},
  DismissedError: {},
  FailedEdit: { message: Schema.String },
  FailedLoad: { message: Schema.String },
  HoveredEffect: { effectId: Schema.NullOr(EffectId) },
  LoadedProject: { snapshot: ProjectSnapshot },
  MovedParam: { key: Schema.String, uid: Schema.Int, value: Schema.Finite },
  ReceivedServerEvent: { event: ServerEvent },
  ReceivedStage: { event: StageEvent },
  RequestedEdit: { edit: Edit },
  SavedEdit: { snapshot: ProjectSnapshot },
  ScrubbedTo: { atUs: Schema.Finite },
  UpdatedFilter: { text: Schema.String },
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
  drafts: Schema.Array(Edit),
  error: Schema.NullOr(Schema.String),
  filter: Schema.String,
  hover: Schema.NullOr(EffectId),
  pending: Schema.Array(Edit),
  playheadUs: Schema.Finite,
  playing: Schema.Boolean,
  quality: Quality,
  seek: Seek,
  selected: Schema.NullOr(Schema.Int),
  server: Schema.NullOr(ProjectSnapshot),
  stage: Schema.Literals(["starting", "running", "lost"]),
  stageMessage: Schema.String,
  stats: Schema.NullOr(StageStats),
});

export type EditorModelValue = typeof EditorModel.Type;

export const initialEditor: EditorModelValue = {
  drafts: [],
  error: null,
  filter: "",
  hover: null,
  pending: [],
  playheadUs: 0,
  playing: false,
  quality: "NORMAL",
  seek: { atUs: 0, serial: 0 },
  selected: null,
  server: null,
  stage: "starting",
  stageMessage: "",
  stats: null,
};

export const localProject = (
  model: EditorModelValue
): ProjectValue | undefined => {
  if (model.server === null) {
    return undefined;
  }

  let { project } = model.server;

  for (const edit of [...model.pending, ...model.drafts]) {
    project = applyEdit(project, edit);
  }

  return project;
};
