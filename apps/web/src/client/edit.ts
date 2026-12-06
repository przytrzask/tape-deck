import {
  Aspect,
  AssetId,
  ClipId,
  EffectId,
  Fps,
  Framing,
  Look,
  PresetName,
  Resolution,
  TimelineClipId,
  TitleAnimationUs,
  TitleFont,
  TitleId,
  TitleLayer,
  TitlePosition,
  TitleSize,
  TitleStyle,
  Transition,
  VersionId,
  addClip,
  addTitle,
  applyPreset,
  moveClip,
  moveTitle,
  removeClip,
  removeTitle,
  setClipLook,
  setEffectParam,
  setLook,
  setMusic,
  setSettings,
  setSound,
  setTransition,
  splitClip,
  toggleEffect,
  trimClip,
  updateTitle,
} from "@tape-deck/domain";
import type { ProjectValue } from "@tape-deck/domain";
import { Match, Option, Result, Schema } from "effect";

const SourceFields = {
  durationUs: Schema.Finite,
  fps: Schema.Finite,
};

const TitleLookFields = {
  font: Schema.optionalKey(TitleFont),
  inUs: Schema.optionalKey(TitleAnimationUs),
  layer: Schema.optionalKey(TitleLayer),
  outUs: Schema.optionalKey(TitleAnimationUs),
  position: Schema.optionalKey(TitlePosition),
  size: Schema.optionalKey(TitleSize),
  style: Schema.optionalKey(TitleStyle),
};

export const Edits = {
  AddClip: Schema.TaggedStruct("AddClip", {
    clipId: ClipId,
    durationUs: Schema.Int,
  }),
  AddTitle: Schema.TaggedStruct("AddTitle", {
    ...TitleLookFields,
    endUs: Schema.Int,
    startUs: Schema.Int,
    text: Schema.String,
  }),
  ApplyPreset: Schema.TaggedStruct("ApplyPreset", { preset: PresetName }),
  MoveClip: Schema.TaggedStruct("MoveClip", {
    timelineClipId: TimelineClipId,
    toIndex: Schema.Int,
  }),
  MoveTitle: Schema.TaggedStruct("MoveTitle", {
    endUs: Schema.Int,
    startUs: Schema.Int,
    titleId: TitleId,
  }),
  Redo: Schema.TaggedStruct("Redo", {}),
  RemoveClip: Schema.TaggedStruct("RemoveClip", {
    timelineClipId: TimelineClipId,
  }),
  RemoveTitle: Schema.TaggedStruct("RemoveTitle", { titleId: TitleId }),
  RestoreVersion: Schema.TaggedStruct("RestoreVersion", {
    versionId: VersionId,
  }),
  SetClipLook: Schema.TaggedStruct("SetClipLook", {
    look: Schema.NullOr(Look),
    timelineClipId: TimelineClipId,
  }),
  SetEffectParam: Schema.TaggedStruct("SetEffectParam", {
    key: Schema.String,
    uid: Schema.Int,
    value: Schema.Finite,
  }),
  SetLook: Schema.TaggedStruct("SetLook", { look: Look }),
  SetMusic: Schema.TaggedStruct("SetMusic", {
    assetId: Schema.NullOr(AssetId),
    gain: Schema.NullOr(Schema.Finite),
  }),
  SetSettings: Schema.TaggedStruct("SetSettings", {
    aspect: Schema.optionalKey(Aspect),
    fps: Schema.optionalKey(Fps),
    framing: Schema.optionalKey(Framing),
    resolution: Schema.optionalKey(Resolution),
  }),
  SetSound: Schema.TaggedStruct("SetSound", {
    gain: Schema.NullOr(Schema.Finite),
    timelineClipId: Schema.NullOr(TimelineClipId),
  }),
  SetTransition: Schema.TaggedStruct("SetTransition", {
    timelineClipId: Schema.NullOr(TimelineClipId),
    transition: Schema.NullOr(Transition),
  }),
  SplitClip: Schema.TaggedStruct("SplitClip", {
    ...SourceFields,
    atUs: Schema.Finite,
    timelineClipId: TimelineClipId,
  }),
  ToggleEffect: Schema.TaggedStruct("ToggleEffect", {
    effectId: EffectId,
    overlay: Schema.NullOr(AssetId),
  }),
  TrimClip: Schema.TaggedStruct("TrimClip", {
    ...SourceFields,
    inUs: Schema.Finite,
    outUs: Schema.Finite,
    timelineClipId: TimelineClipId,
  }),
  Undo: Schema.TaggedStruct("Undo", {}),
  UpdateTitle: Schema.TaggedStruct("UpdateTitle", {
    ...TitleLookFields,
    text: Schema.optionalKey(Schema.String),
    titleId: TitleId,
  }),
};

export const Edit = Schema.Union([
  Edits.AddClip,
  Edits.AddTitle,
  Edits.ApplyPreset,
  Edits.MoveClip,
  Edits.MoveTitle,
  Edits.Redo,
  Edits.RemoveClip,
  Edits.RemoveTitle,
  Edits.RestoreVersion,
  Edits.SetClipLook,
  Edits.SetEffectParam,
  Edits.SetLook,
  Edits.SetMusic,
  Edits.SetSettings,
  Edits.SetSound,
  Edits.SetTransition,
  Edits.SplitClip,
  Edits.ToggleEffect,
  Edits.TrimClip,
  Edits.Undo,
  Edits.UpdateTitle,
]);

export type EditValue = typeof Edit.Type;

export const tryEdit = (
  project: ProjectValue,
  edit: EditValue
): Result.Result<ProjectValue, { readonly message: string }> =>
  Match.value(edit).pipe(
    Match.tagsExhaustive({
      AddClip: ({ clipId, durationUs }) =>
        addClip(project, { clipId, durationUs }),
      AddTitle: ({ _tag, ...input }) => addTitle(project, input),
      ApplyPreset: ({ preset }) =>
        Result.succeed(applyPreset(project, { preset })),
      MoveClip: ({ timelineClipId, toIndex }) =>
        moveClip(project, { timelineClipId, toIndex }),
      MoveTitle: ({ _tag, ...input }) => moveTitle(project, input),
      Redo: () => Result.succeed(project),
      RemoveClip: ({ timelineClipId }) =>
        removeClip(project, { timelineClipId }),
      RemoveTitle: ({ titleId }) => removeTitle(project, { titleId }),
      RestoreVersion: () => Result.succeed(project),
      SetClipLook: ({ look, timelineClipId }) =>
        setClipLook(project, { look: Option.fromNullOr(look), timelineClipId }),
      SetEffectParam: ({ key, uid, value }) =>
        setEffectParam(project, { key, uid, value }),
      SetLook: ({ look }) => setLook(project, { look }),
      SetMusic: ({ assetId, gain }) =>
        setMusic(project, { assetId, gain: gain ?? undefined }),
      SetSettings: ({ _tag, ...settings }) =>
        Result.succeed(setSettings(project, { settings })),
      SetSound: ({ gain, timelineClipId }) =>
        setSound(project, {
          gain,
          timelineClipId: timelineClipId ?? undefined,
        }),
      SetTransition: ({ timelineClipId, transition }) =>
        setTransition(project, {
          timelineClipId: timelineClipId ?? undefined,
          transition,
        }),
      SplitClip: ({ atUs, durationUs, fps, timelineClipId }) =>
        splitClip(project, {
          atUs,
          source: { durationUs, fps },
          timelineClipId,
        }),
      ToggleEffect: ({ effectId, overlay }) =>
        Result.succeed(
          toggleEffect(project, { effectId, overlay: overlay ?? undefined })
        ),
      TrimClip: ({ durationUs, fps, inUs, outUs, timelineClipId }) =>
        trimClip(project, {
          inUs,
          outUs,
          source: { durationUs, fps },
          timelineClipId,
        }),
      Undo: () => Result.succeed(project),
      UpdateTitle: ({ _tag, ...input }) => updateTitle(project, input),
    })
  );

export const applyEdit = (
  project: ProjectValue,
  edit: EditValue
): ProjectValue => Result.getOrElse(tryEdit(project, edit), () => project);
