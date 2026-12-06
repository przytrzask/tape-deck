import { Option, Result } from "effect";

import { EFFECT_PARAMS, defaultParams } from "./effects.js";
import type { EffectIdValue } from "./effects.js";
import { EditRejected } from "./errors/edit-rejected.js";
import { clipParts } from "./footage.js";
import type { ClipIdValue } from "./footage.js";
import { Micros, ProjectId, Revision } from "./ids.js";
import type { AssetId } from "./ids.js";
import { lookFromSteps, instanceFromStep } from "./look.js";
import type { EffectInstanceValue, LookValue } from "./look.js";
import { presetNamed } from "./presets.js";
import type { PresetNameValue } from "./presets.js";
import { DEFAULT_SETTINGS, TimelineClipId } from "./project.js";
import type {
  ProjectValue,
  SettingsValue,
  TimelineClipIdValue,
  TimelineClipValue,
} from "./project.js";

type AssetIdValue = typeof AssetId.Type;

export type EditResult = Result.Result<ProjectValue, EditRejected>;

const reject = (project: ProjectValue, message: string): EditResult =>
  Result.fail(new EditRejected({ message, projectId: project.id }));

export const slugOf = (name: string) => {
  const slug = name
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");

  return ProjectId.make(slug === "" ? "project" : slug);
};

export const createProject = (input: {
  readonly id: typeof ProjectId.Type;
  readonly name: string;
  readonly settings?: SettingsValue;
}): ProjectValue => ({
  clipSound: 0.2,
  clips: [],
  defaultTransition: "CUT",
  id: input.id,
  look: { effects: [] },
  music: Option.none(),
  name: input.name,
  revision: Revision.make(0),
  schemaVersion: 1,
  settings: input.settings ?? DEFAULT_SETTINGS,
});

export const looksOf = (project: ProjectValue): readonly LookValue[] => [
  project.look,
  ...project.clips.flatMap((clip) => Option.toArray(clip.look)),
];

export const nextUid = (project: ProjectValue) =>
  Math.max(
    0,
    ...looksOf(project).flatMap((look) =>
      look.effects.map((effect) => effect.uid)
    )
  ) + 1;

const clipNumber = (id: TimelineClipIdValue) => Number(id.slice(5));

export const nextClipId = (project: ProjectValue) =>
  TimelineClipId.make(
    `clip-${Math.max(0, ...project.clips.map((clip) => clipNumber(clip.id))) + 1}`
  );

export const paramProblem = (
  effectId: EffectIdValue,
  key: string,
  value: number
): string | undefined => {
  const spec = EFFECT_PARAMS[effectId].find((param) => param.key === key);

  if (spec === undefined) {
    const known = EFFECT_PARAMS[effectId].map((param) => param.key);

    return `${effectId} has no param "${key}". Fix: use one of ${known.length === 0 ? "(none)" : known.join(", ")}.`;
  }

  if (spec.type === "select") {
    return Number.isInteger(value) && value >= 0 && value < spec.options.length
      ? undefined
      : `${effectId}.${key} (${spec.label}) is an option index from 0 to ${spec.options.length - 1}, not ${value}. Fix: pick one of ${spec.options.map((option, index) => `${index} = ${option}`).join(", ")}.`;
  }

  return Number.isFinite(value) && value >= spec.min && value <= spec.max
    ? undefined
    : `${effectId}.${key} (${spec.label}) must be between ${spec.min} and ${spec.max}, not ${value}. Fix: send a value in that range.`;
};

const instanceProblem = (instance: EffectInstanceValue) => {
  const problem = Object.entries(instance.params)
    .map(([key, value]) => paramProblem(instance.effectId, key, value))
    .find((found) => found !== undefined);

  return problem === undefined
    ? problem
    : `Effect uid ${instance.uid}: ${problem}`;
};

export const lookProblem = (
  look: LookValue,
  taken: ReadonlySet<number> = new Set()
): string | undefined => {
  const seen = new Set(taken);

  for (const instance of look.effects) {
    if (seen.has(instance.uid)) {
      return `Effect uid ${instance.uid} is used twice in the project. Fix: give every effect in the look its own uid, for example the next free one.`;
    }

    seen.add(instance.uid);

    const problem = instanceProblem(instance);

    if (problem !== undefined) {
      return problem;
    }
  }

  return undefined;
};

const withDefaults = (instance: EffectInstanceValue): EffectInstanceValue => ({
  ...instance,
  params: { ...defaultParams(instance.effectId), ...instance.params },
});

const mapInstance = (
  look: LookValue,
  uid: number,
  update: (instance: EffectInstanceValue) => EffectInstanceValue
): LookValue => ({
  effects: look.effects.map((instance) =>
    instance.uid === uid ? update(instance) : instance
  ),
});

export const findInstance = (
  look: LookValue,
  uid: number
): EffectInstanceValue | undefined =>
  look.effects.find((instance) => instance.uid === uid);

export const toggleInLook = (
  look: LookValue,
  effectId: EffectIdValue,
  uid: number,
  overlay: Option.Option<AssetIdValue> = Option.none()
): LookValue => {
  if (
    effectId !== "overlay" &&
    look.effects.some((instance) => instance.effectId === effectId)
  ) {
    return {
      effects: look.effects.filter(
        (instance) => instance.effectId !== effectId
      ),
    };
  }

  const added = instanceFromStep({ effectId }, uid);

  return {
    effects: [
      ...look.effects,
      effectId === "overlay" ? { ...added, overlay } : added,
    ],
  };
};

export const removeInstance = (look: LookValue, uid: number): LookValue => ({
  effects: look.effects.filter((instance) => instance.uid !== uid),
});

export const moveInstance = (
  look: LookValue,
  uid: number,
  toIndex: number
): LookValue => {
  const moving = findInstance(look, uid);

  if (moving === undefined) {
    return look;
  }

  const rest = look.effects.filter((instance) => instance.uid !== uid);
  const at = Math.max(0, Math.min(rest.length, Math.trunc(toIndex)));

  return { effects: [...rest.slice(0, at), moving, ...rest.slice(at)] };
};

export const setInstanceEnabled = (
  look: LookValue,
  uid: number,
  enabled: boolean
): LookValue =>
  mapInstance(look, uid, (instance) => ({ ...instance, enabled }));

export const setInstanceOverlay = (
  look: LookValue,
  uid: number,
  overlay: Option.Option<AssetIdValue>
): LookValue =>
  mapInstance(look, uid, (instance) => ({ ...instance, overlay }));

export const setInstanceParam = (
  look: LookValue,
  uid: number,
  key: string,
  value: number
): LookValue =>
  mapInstance(look, uid, (instance) => ({
    ...instance,
    params: { ...instance.params, [key]: value },
  }));

export const resetInstance = (look: LookValue, uid: number): LookValue =>
  mapInstance(look, uid, (instance) => ({
    ...instance,
    enabled: true,
    params: defaultParams(instance.effectId),
  }));

const withFilmLook = (project: ProjectValue, look: LookValue) => ({
  ...project,
  look,
});

const clipUids = (project: ProjectValue) =>
  new Set(
    project.clips.flatMap((clip) =>
      Option.match(clip.look, {
        onNone: () => [],
        onSome: (look) => look.effects.map((effect) => effect.uid),
      })
    )
  );

export const setLook = (
  project: ProjectValue,
  input: { readonly look: LookValue }
): EditResult => {
  const problem = lookProblem(input.look, clipUids(project));

  if (problem !== undefined) {
    return reject(project, `The look was not saved. ${problem}`);
  }

  return Result.succeed(
    withFilmLook(project, { effects: input.look.effects.map(withDefaults) })
  );
};

export const toggleEffect = (
  project: ProjectValue,
  input: {
    readonly effectId: EffectIdValue;
    readonly overlay?: AssetIdValue | undefined;
  }
): ProjectValue =>
  withFilmLook(
    project,
    toggleInLook(
      project.look,
      input.effectId,
      nextUid(project),
      Option.fromUndefinedOr(input.overlay)
    )
  );

const instanceIn = (project: ProjectValue, uid: number) =>
  looksOf(project)
    .flatMap((look) => look.effects)
    .find((instance) => instance.uid === uid);

const mapEveryLook = (
  project: ProjectValue,
  update: (look: LookValue) => LookValue
): ProjectValue => ({
  ...project,
  clips: project.clips.map((clip) => ({
    ...clip,
    look: clip.look.pipe(Option.map(update)),
  })),
  look: update(project.look),
});

export const setEffectParam = (
  project: ProjectValue,
  input: { readonly key: string; readonly uid: number; readonly value: number }
): EditResult => {
  const instance = instanceIn(project, input.uid);

  if (instance === undefined) {
    return reject(
      project,
      `There is no effect with uid ${input.uid} in project ${project.id}. Fix: call getProject and use a uid from the look.`
    );
  }

  const problem = paramProblem(instance.effectId, input.key, input.value);

  if (problem !== undefined) {
    return reject(project, problem);
  }

  return Result.succeed(
    mapEveryLook(project, (look) =>
      setInstanceParam(look, input.uid, input.key, input.value)
    )
  );
};

export const applyPreset = (
  project: ProjectValue,
  input: { readonly preset: PresetNameValue }
): ProjectValue =>
  withFilmLook(
    project,
    lookFromSteps(presetNamed(input.preset).steps, nextUid(project))
  );

export const addClip = (
  project: ProjectValue,
  input: {
    readonly at?: number | undefined;
    readonly clipId: ClipIdValue;
    readonly durationUs: number;
  }
): EditResult => {
  if (!(input.durationUs > 0)) {
    return reject(
      project,
      `Clip ${input.clipId} has no length, so it cannot play. Fix: pick another clip from listClips.`
    );
  }

  const at = input.at ?? project.clips.length;

  if (!Number.isInteger(at) || at < 0 || at > project.clips.length) {
    return reject(
      project,
      `Position ${at} is outside the timeline, which has ${project.clips.length} clips. Fix: pass \`at\` from 0 to ${project.clips.length}, or leave it out to add the clip at the end.`
    );
  }

  const { file, trip } = clipParts(input.clipId);

  const clip: TimelineClipValue = {
    id: nextClipId(project),
    inUs: Micros.make(0),
    look: Option.none(),
    outUs: Micros.make(Math.trunc(input.durationUs)),
    sound: Option.none(),
    source: { file, trip },
    transitionToNext: Option.none(),
  };

  return Result.succeed({
    ...project,
    clips: [...project.clips.slice(0, at), clip, ...project.clips.slice(at)],
  });
};

export const removeClip = (
  project: ProjectValue,
  input: { readonly timelineClipId: TimelineClipIdValue }
): EditResult =>
  project.clips.some((clip) => clip.id === input.timelineClipId)
    ? Result.succeed({
        ...project,
        clips: project.clips.filter((clip) => clip.id !== input.timelineClipId),
      })
    : reject(
        project,
        `There is no clip ${input.timelineClipId} on the timeline of ${project.id}. Fix: call getProject and use a clip id from \`clips\`.`
      );

export const effectsIn = (look: LookValue): ReadonlySet<EffectIdValue> =>
  new Set(look.effects.map((instance) => instance.effectId));
