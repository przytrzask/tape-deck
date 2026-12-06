import { Option, Result } from "effect";

import { blendHint } from "./assets.js";
import {
  EFFECT_PARAMS,
  KEY_GREEN,
  KEY_OFF,
  blendIndex,
  defaultParams,
} from "./effects.js";
import type { BlendModeValue, EffectIdValue } from "./effects.js";
import { EditRejected } from "./errors/edit-rejected.js";
import { clipParts } from "./footage.js";
import type { ClipIdValue } from "./footage.js";
import { Micros, ProjectId, Revision } from "./ids.js";
import type { AssetId } from "./ids.js";
import { lookFromSteps, instanceFromStep } from "./look.js";
import type { EffectInstanceValue, LookValue } from "./look.js";
import { frameIndexAt, frameTimeUs } from "./plan.js";
import type { TransitionValue } from "./plan.js";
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
  titles: [],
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
      effectId === "overlay"
        ? Option.match(overlay, {
            onNone: () => added,
            onSome: (asset) => ({
              ...added,
              overlay,
              params: { ...added.params, mode: blendIndex(blendHint(asset)) },
            }),
          })
        : added,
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

export interface OverlaySuggestion {
  readonly blend: BlendModeValue;
  readonly greenScreen?: boolean;
}

const suggestedParams = (suggested: OverlaySuggestion) =>
  suggested.greenScreen === undefined
    ? { mode: blendIndex(suggested.blend) }
    : {
        key: suggested.greenScreen ? KEY_GREEN : KEY_OFF,
        mode: blendIndex(suggested.greenScreen ? "NORMAL" : suggested.blend),
      };

export const setInstanceOverlay = (
  look: LookValue,
  uid: number,
  overlay: Option.Option<AssetIdValue>,
  suggested?: OverlaySuggestion
): LookValue =>
  mapInstance(look, uid, (instance) =>
    suggested === undefined
      ? { ...instance, overlay }
      : {
          ...instance,
          overlay,
          params: { ...instance.params, ...suggestedParams(suggested) },
        }
  );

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

const missingClip = (project: ProjectValue, timelineClipId: string) =>
  reject(
    project,
    `There is no clip ${timelineClipId} on the timeline of ${project.id}. Fix: call getProject and use a clip id from \`clips\`.`
  );

const clipOn = (project: ProjectValue, timelineClipId: string) =>
  project.clips.find((clip) => clip.id === timelineClipId);

const replaceClip = (
  project: ProjectValue,
  timelineClipId: string,
  replacement: readonly TimelineClipValue[]
): ProjectValue => ({
  ...project,
  clips: project.clips.flatMap((clip) =>
    clip.id === timelineClipId ? replacement : [clip]
  ),
});

export interface SourceFrames {
  readonly durationUs: number;
  readonly fps: number;
}

const framesPerSecond = (source: SourceFrames) =>
  Number.isFinite(source.fps) && source.fps > 0 ? source.fps : 1_000_000;

const nearestFrame = (us: number, source: SourceFrames) =>
  Math.round((us * framesPerSecond(source)) / 1_000_000);

const frameStart = (frame: number, source: SourceFrames) =>
  frameTimeUs(framesPerSecond(source), frame);

const frameCount = (source: SourceFrames) =>
  frameIndexAt(framesPerSecond(source), Math.trunc(source.durationUs) - 1) + 1;

const frameEnd = (frame: number, source: SourceFrames) =>
  frame >= frameCount(source)
    ? Math.trunc(source.durationUs)
    : frameStart(frame, source);

export const snapToFrame = (us: number, source: SourceFrames) =>
  frameEnd(
    Math.max(0, Math.min(frameCount(source), nearestFrame(us, source))),
    source
  );

const sourceProblem = (source: SourceFrames) =>
  Number.isFinite(source.durationUs) && source.durationUs >= 1
    ? undefined
    : "The footage clip has no length in the trip index. Fix: call listClips for its trip so the host probes it again.";

const microsOf = (us: number) => Micros.make(Math.trunc(us));

const trimmedRange = (
  clip: TimelineClipValue,
  input: { readonly inUs: number; readonly outUs: number },
  source: SourceFrames
) => {
  const last = frameCount(source);
  const clampFrame = (frame: number) => Math.max(0, Math.min(last, frame));
  let inFrame = clampFrame(nearestFrame(input.inUs, source));

  let outFrame =
    input.outUs >= source.durationUs
      ? last
      : clampFrame(nearestFrame(input.outUs, source));

  if (outFrame <= inFrame) {
    if (inFrame === nearestFrame(clip.inUs, source)) {
      outFrame = Math.min(last, inFrame + 1);
      inFrame = outFrame - 1;
    } else {
      inFrame = Math.max(0, outFrame - 1);
      outFrame = inFrame + 1;
    }
  }

  return {
    inUs: microsOf(frameStart(inFrame, source)),
    outUs: microsOf(frameEnd(outFrame, source)),
  };
};

export const trimClip = (
  project: ProjectValue,
  input: {
    readonly inUs: number;
    readonly outUs: number;
    readonly source: SourceFrames;
    readonly timelineClipId: TimelineClipIdValue;
  }
): EditResult => {
  const clip = clipOn(project, input.timelineClipId);

  if (clip === undefined) {
    return missingClip(project, input.timelineClipId);
  }

  const problem = sourceProblem(input.source);

  if (problem !== undefined) {
    return reject(project, problem);
  }

  if (
    !Number.isFinite(input.inUs) ||
    !Number.isFinite(input.outUs) ||
    input.outUs <= input.inUs
  ) {
    return reject(
      project,
      `The trim of ${clip.id} ends at ${input.outUs} µs, which is not after its start ${input.inUs} µs. Fix: send an outUs greater than inUs, both microseconds into the footage clip (0 to ${Math.trunc(input.source.durationUs)}).`
    );
  }

  return Result.succeed(
    replaceClip(project, clip.id, [
      { ...clip, ...trimmedRange(clip, input, input.source) },
    ])
  );
};

export const renumberLook = (look: LookValue, firstUid: number): LookValue => ({
  effects: look.effects.map((instance, index) => ({
    ...instance,
    uid: firstUid + index,
  })),
});

export const splitClip = (
  project: ProjectValue,
  input: {
    readonly atUs: number;
    readonly source: SourceFrames;
    readonly timelineClipId: TimelineClipIdValue;
  }
): EditResult => {
  const clip = clipOn(project, input.timelineClipId);

  if (clip === undefined) {
    return missingClip(project, input.timelineClipId);
  }

  const atUs = Number.isFinite(input.atUs)
    ? snapToFrame(input.atUs, input.source)
    : Number.NaN;

  if (!(atUs > clip.inUs) || !(atUs < clip.outUs)) {
    return reject(
      project,
      `Clip ${clip.id} cannot be split at ${input.atUs} µs: both parts need at least one frame. Fix: send an atUs between its inUs ${clip.inUs} and outUs ${clip.outUs} (microseconds into the footage clip), at least one frame from each end.`
    );
  }

  const firstId = nextClipId(project);
  const secondId = TimelineClipId.make(`clip-${clipNumber(firstId) + 1}`);

  return Result.succeed(
    replaceClip(project, clip.id, [
      {
        ...clip,
        id: firstId,
        outUs: microsOf(atUs),
        transitionToNext: Option.none(),
      },
      {
        ...clip,
        id: secondId,
        inUs: microsOf(atUs),
        look: clip.look.pipe(
          Option.map((look) => renumberLook(look, nextUid(project)))
        ),
      },
    ])
  );
};

export const moveClip = (
  project: ProjectValue,
  input: {
    readonly timelineClipId: TimelineClipIdValue;
    readonly toIndex: number;
  }
): EditResult => {
  const clip = clipOn(project, input.timelineClipId);

  if (clip === undefined) {
    return missingClip(project, input.timelineClipId);
  }

  const last = project.clips.length - 1;

  if (
    !Number.isInteger(input.toIndex) ||
    input.toIndex < 0 ||
    input.toIndex > last
  ) {
    return reject(
      project,
      `Position ${input.toIndex} is outside the timeline, which has ${project.clips.length} clips. Fix: pass a toIndex from 0 to ${last}.`
    );
  }

  const rest = project.clips.filter((other) => other.id !== clip.id);

  return Result.succeed({
    ...project,
    clips: [
      ...rest.slice(0, input.toIndex),
      clip,
      ...rest.slice(input.toIndex),
    ],
  });
};

const uidsOutside = (project: ProjectValue, timelineClipId: string) =>
  new Set(
    [
      project.look,
      ...project.clips.flatMap((clip) =>
        clip.id === timelineClipId ? [] : Option.toArray(clip.look)
      ),
    ].flatMap((look) => look.effects.map((effect) => effect.uid))
  );

export const setClipLook = (
  project: ProjectValue,
  input: {
    readonly look: Option.Option<LookValue>;
    readonly timelineClipId: TimelineClipIdValue;
  }
): EditResult => {
  const clip = clipOn(project, input.timelineClipId);

  if (clip === undefined) {
    return missingClip(project, input.timelineClipId);
  }

  if (Option.isNone(input.look)) {
    return Result.succeed(
      replaceClip(project, clip.id, [{ ...clip, look: Option.none() }])
    );
  }

  const problem = lookProblem(input.look.value, uidsOutside(project, clip.id));

  if (problem !== undefined) {
    return reject(project, `The look of ${clip.id} was not saved. ${problem}`);
  }

  return Result.succeed(
    replaceClip(project, clip.id, [
      {
        ...clip,
        look: Option.some({
          effects: input.look.value.effects.map(withDefaults),
        }),
      },
    ])
  );
};

export const ownLookOf = (project: ProjectValue): LookValue =>
  renumberLook(project.look, nextUid(project));

const gainProblem = (gain: number) =>
  Number.isFinite(gain) && gain >= 0 && gain <= 2
    ? undefined
    : `A sound level is between 0 (silent) and 2, not ${gain}. Fix: send a gain in that range, for example 1 for the sound as recorded.`;

export const setSound = (
  project: ProjectValue,
  input: {
    readonly gain: number | null;
    readonly timelineClipId?: TimelineClipIdValue | undefined;
  }
): EditResult => {
  const problem = input.gain === null ? undefined : gainProblem(input.gain);

  if (problem !== undefined) {
    return reject(project, problem);
  }

  if (input.timelineClipId === undefined) {
    return input.gain === null
      ? reject(
          project,
          "The film's clip sound needs a level. Fix: send a gain from 0 to 2, or pass timelineClipId to set one clip back to the film level."
        )
      : Result.succeed({ ...project, clipSound: input.gain });
  }

  const clip = clipOn(project, input.timelineClipId);

  if (clip === undefined) {
    return missingClip(project, input.timelineClipId);
  }

  return Result.succeed(
    replaceClip(project, clip.id, [
      { ...clip, sound: Option.fromNullOr(input.gain) },
    ])
  );
};

export const setTransition = (
  project: ProjectValue,
  input: {
    readonly timelineClipId?: TimelineClipIdValue | undefined;
    readonly transition: TransitionValue | null;
  }
): EditResult => {
  if (input.timelineClipId === undefined) {
    return input.transition === null
      ? reject(
          project,
          "The film's default transition needs a value. Fix: send CUT, FADE, TRACKING_GLITCH or STATIC, or pass timelineClipId to set one cut back to the film default."
        )
      : Result.succeed({ ...project, defaultTransition: input.transition });
  }

  const clip = clipOn(project, input.timelineClipId);

  if (clip === undefined) {
    return missingClip(project, input.timelineClipId);
  }

  return Result.succeed(
    replaceClip(project, clip.id, [
      { ...clip, transitionToNext: Option.fromNullOr(input.transition) },
    ])
  );
};

export const setMusic = (
  project: ProjectValue,
  input: {
    readonly assetId: AssetIdValue | null;
    readonly gain?: number | undefined;
  }
): EditResult => {
  if (input.gain !== undefined) {
    const problem = gainProblem(input.gain);

    if (problem !== undefined) {
      return reject(project, problem);
    }
  }

  if (input.assetId === null) {
    return Result.succeed({ ...project, music: Option.none() });
  }

  const gain =
    input.gain ??
    Option.match(project.music, {
      onNone: () => 1,
      onSome: (music) => music.gain,
    });

  return Result.succeed({
    ...project,
    music: Option.some({ assetId: input.assetId, gain }),
  });
};

export const setSettings = (
  project: ProjectValue,
  input: { readonly settings: Partial<SettingsValue> }
): ProjectValue => ({
  ...project,
  settings: { ...project.settings, ...input.settings },
});

export const filmLengthUs = (project: ProjectValue) =>
  project.clips.reduce(
    (sum, clip) => sum + Math.max(0, clip.outUs - clip.inUs),
    0
  );
