import {
  clipRefId,
  lookFromSteps,
  looksOf,
  nextUid,
  ownLookOf,
  planProject,
  presetNamed,
  segmentsAt,
  toggleInLook,
} from "@tape-deck/domain";
import type {
  AssetId,
  ClipMediaStateValue,
  EffectIdValue,
  LookValue,
  PresetNameValue,
  ProjectValue,
  SourceFrames,
  TimelineClipIdValue,
  TimelineClipValue,
} from "@tape-deck/domain";
import { Option, Result } from "effect";

import { Edits, tryEdit } from "../client/edit.js";
import type { EditValue } from "../client/edit.js";
import type { DragValue } from "./editor-state.js";

export const DRAG_SLOP_PX = 3;

export const sourceFramesOf = (
  media: readonly ClipMediaStateValue[],
  clip: TimelineClipValue
): SourceFrames => {
  const known = media.find((entry) => entry.clipId === clipRefId(clip.source));

  return {
    durationUs: known?.durationUs ?? clip.outUs,
    fps: known?.fps ?? 0,
  };
};

export const clipStarts = (project: ProjectValue) => {
  const starts = new Map<TimelineClipIdValue, number>();
  let at = 0;

  for (const clip of project.clips) {
    starts.set(clip.id, at);
    at += Math.max(0, clip.outUs - clip.inUs);
  }

  return { durationUs: at, starts };
};

const lengthOf = (clip: TimelineClipValue) => clip.outUs - clip.inUs;

const moveTarget = (
  project: ProjectValue,
  clip: TimelineClipValue,
  deltaUs: number
) => {
  const { starts } = clipStarts(project);
  const centre = (starts.get(clip.id) ?? 0) + lengthOf(clip) / 2 + deltaUs;

  return project.clips.filter(
    (other) =>
      other.id !== clip.id &&
      (starts.get(other.id) ?? 0) + lengthOf(other) / 2 < centre
  ).length;
};

export const dragEdit = (
  project: ProjectValue,
  media: readonly ClipMediaStateValue[],
  drag: DragValue,
  x: number
): EditValue | undefined => {
  const clip = project.clips.find((each) => each.id === drag.timelineClipId);

  if (clip === undefined) {
    return undefined;
  }

  const deltaUs = (x - drag.startX) * drag.usPerPx;
  const source = sourceFramesOf(media, clip);

  if (drag.part === "body") {
    const toIndex = moveTarget(project, clip, deltaUs);

    return toIndex === project.clips.indexOf(clip)
      ? undefined
      : Edits.MoveClip.make({ timelineClipId: clip.id, toIndex });
  }

  return Edits.TrimClip.make({
    ...source,
    inUs:
      drag.part === "in"
        ? Math.max(0, Math.min(clip.outUs - 1, clip.inUs + deltaUs))
        : clip.inUs,
    outUs:
      drag.part === "out"
        ? Math.max(clip.inUs + 1, clip.outUs + deltaUs)
        : clip.outUs,
    timelineClipId: clip.id,
  });
};

export const splitAtPlayhead = (
  project: ProjectValue,
  media: readonly ClipMediaStateValue[],
  playheadUs: number
): Result.Result<EditValue, string> => {
  const [active] = segmentsAt(planProject(project, media), playheadUs);

  const clip =
    active === undefined
      ? undefined
      : project.clips.find((each) => each.id === active.segment.clipId);

  if (active === undefined || clip === undefined) {
    return Result.fail(
      "There is no clip under the playhead to split. Fix: move the playhead onto a clip, then press S."
    );
  }

  const edit = Edits.SplitClip.make({
    ...sourceFramesOf(media, clip),
    atUs: active.sourceUs,
    timelineClipId: clip.id,
  });

  return Result.match(tryEdit(project, edit), {
    onFailure: (failure) => Result.fail(failure.message),
    onSuccess: () => Result.succeed(edit),
  });
};

export type TrimSideValue = "in" | "out";

export interface TrimAtPlayhead {
  readonly edit: EditValue;
  readonly playheadUs: number;
}

const filmStartOf = (
  project: ProjectValue,
  media: readonly ClipMediaStateValue[],
  timelineClipId: TimelineClipIdValue
) =>
  planProject(project, media).segments.find(
    (segment) => segment.clipId === timelineClipId
  )?.startUs;

const unchanged = (project: ProjectValue, clip: TimelineClipValue): boolean => {
  const after = project.clips.find((each) => each.id === clip.id);

  return after?.inUs === clip.inUs && after.outUs === clip.outUs;
};

export const trimAtPlayhead = (
  project: ProjectValue,
  media: readonly ClipMediaStateValue[],
  playheadUs: number,
  side: TrimSideValue
): Result.Result<TrimAtPlayhead, string> => {
  const key = side === "in" ? "[" : "]";
  const [active] = segmentsAt(planProject(project, media), playheadUs);

  const clip =
    active === undefined
      ? undefined
      : project.clips.find((each) => each.id === active.segment.clipId);

  if (active === undefined || clip === undefined) {
    return Result.fail(`${key} · NO CLIP UNDER THE PLAYHEAD`);
  }

  if (side === "out" && active.sourceUs <= clip.inUs) {
    return Result.fail(`${key} · THE PLAYHEAD IS ON THE CLIP'S FIRST FRAME`);
  }

  const edit = Edits.TrimClip.make({
    ...sourceFramesOf(media, clip),
    inUs: side === "in" ? active.sourceUs : clip.inUs,
    outUs: side === "out" ? active.sourceUs : clip.outUs,
    timelineClipId: clip.id,
  });

  return Result.match(tryEdit(project, edit), {
    onFailure: (failure) => Result.fail(failure.message),
    onSuccess: (trimmed) =>
      unchanged(trimmed, clip)
        ? Result.fail(
            `${key} · THE CLIP ALREADY ${side === "in" ? "STARTS" : "ENDS"} HERE`
          )
        : Result.succeed({
            edit,
            playheadUs:
              side === "in"
                ? (filmStartOf(trimmed, media, clip.id) ?? playheadUs)
                : playheadUs,
          }),
  });
};

export const splitResult = (
  before: ProjectValue,
  after: ProjectValue
): TimelineClipIdValue | null => {
  const known = new Set(before.clips.map((clip) => clip.id));
  const added = after.clips.filter((clip) => !known.has(clip.id));

  return added.at(-1)?.id ?? null;
};

type AssetIdValue = typeof AssetId.Type;

export interface LookScope {
  readonly clip: TimelineClipValue | undefined;
  readonly commit: (look: LookValue) => EditValue;
  readonly look: LookValue;
  readonly own: boolean;
  readonly preset: (preset: PresetNameValue) => EditValue;
  readonly toggle: (
    effectId: EffectIdValue,
    overlay: AssetIdValue | null
  ) => EditValue;
}

export const lookScope = (
  project: ProjectValue | undefined,
  selectedClip: TimelineClipIdValue | null
): LookScope => {
  const film = project?.look ?? { effects: [] };

  const clip =
    selectedClip === null
      ? undefined
      : project?.clips.find((each) => each.id === selectedClip);

  if (project === undefined || clip === undefined || Option.isNone(clip.look)) {
    return {
      clip,
      commit: (look) => Edits.SetLook.make({ look }),
      look: film,
      own: false,
      preset: (preset) => Edits.ApplyPreset.make({ preset }),
      toggle: (effectId, overlay) =>
        Edits.ToggleEffect.make({ effectId, overlay }),
    };
  }

  const own = clip.look.value;

  const commit = (look: LookValue) =>
    Edits.SetClipLook.make({ look, timelineClipId: clip.id });

  return {
    clip,
    commit,
    look: own,
    own: true,
    preset: (preset) =>
      commit(lookFromSteps(presetNamed(preset).steps, nextUid(project))),
    toggle: (effectId, overlay) =>
      commit(
        toggleInLook(
          own,
          effectId,
          nextUid(project),
          Option.fromNullOr(overlay)
        )
      ),
  };
};

export const ownLookEdit = (
  project: ProjectValue,
  clip: TimelineClipValue
): EditValue =>
  Edits.SetClipLook.make({
    look: Option.isSome(clip.look) ? null : ownLookOf(project),
    timelineClipId: clip.id,
  });

export const addedOverlay = (
  before: ProjectValue,
  after: ProjectValue,
  selectedClip: TimelineClipIdValue | null
): number | null => {
  const was = lookScope(before, selectedClip);
  const now = lookScope(after, selectedClip);

  if (was.own !== now.own) {
    return null;
  }

  const known = new Set(
    looksOf(before).flatMap((look) => look.effects.map((each) => each.uid))
  );

  return (
    now.look.effects.find(
      (instance) => instance.effectId === "overlay" && !known.has(instance.uid)
    )?.uid ?? null
  );
};
