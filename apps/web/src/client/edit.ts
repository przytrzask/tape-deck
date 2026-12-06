import {
  AssetId,
  ClipId,
  EffectId,
  Look,
  PresetName,
  TimelineClipId,
  addClip,
  applyPreset,
  removeClip,
  setEffectParam,
  setLook,
  toggleEffect,
} from "@tape-deck/domain";
import type { ProjectValue } from "@tape-deck/domain";
import { Match, Result, Schema } from "effect";

export const Edits = {
  AddClip: Schema.TaggedStruct("AddClip", {
    clipId: ClipId,
    durationUs: Schema.Int,
  }),
  ApplyPreset: Schema.TaggedStruct("ApplyPreset", { preset: PresetName }),
  RemoveClip: Schema.TaggedStruct("RemoveClip", {
    timelineClipId: TimelineClipId,
  }),
  SetEffectParam: Schema.TaggedStruct("SetEffectParam", {
    key: Schema.String,
    uid: Schema.Int,
    value: Schema.Finite,
  }),
  SetLook: Schema.TaggedStruct("SetLook", { look: Look }),
  ToggleEffect: Schema.TaggedStruct("ToggleEffect", {
    effectId: EffectId,
    overlay: Schema.NullOr(AssetId),
  }),
};

export const Edit = Schema.Union([
  Edits.AddClip,
  Edits.ApplyPreset,
  Edits.RemoveClip,
  Edits.SetEffectParam,
  Edits.SetLook,
  Edits.ToggleEffect,
]);

export type EditValue = typeof Edit.Type;

export const applyEdit = (
  project: ProjectValue,
  edit: EditValue
): ProjectValue => {
  const keep = (result: Result.Result<ProjectValue, unknown>) =>
    Result.getOrElse(result, () => project);

  return Match.value(edit).pipe(
    Match.tagsExhaustive({
      AddClip: ({ clipId, durationUs }) =>
        keep(addClip(project, { clipId, durationUs })),
      ApplyPreset: ({ preset }) => applyPreset(project, { preset }),
      RemoveClip: ({ timelineClipId }) =>
        keep(removeClip(project, { timelineClipId })),
      SetEffectParam: ({ key, uid, value }) =>
        keep(setEffectParam(project, { key, uid, value })),
      SetLook: ({ look }) => keep(setLook(project, { look })),
      ToggleEffect: ({ effectId, overlay }) =>
        toggleEffect(project, { effectId, overlay: overlay ?? undefined }),
    })
  );
};
