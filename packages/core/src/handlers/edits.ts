import { implement } from "@tape-deck/capability/implement";
import {
  addClip as addClipEdit,
  addTitle as addTitleEdit,
  applyPreset as applyPresetEdit,
  clipRefId,
  createProject as newProject,
  filmTimeline,
  looksOf,
  moveClip as moveClipEdit,
  moveTitle as moveTitleEdit,
  removeClip as removeClipEdit,
  removeTitle as removeTitleEdit,
  setClipLook as setClipLookEdit,
  setEffectParam as setEffectParamEdit,
  setLook as setLookEdit,
  setMusic as setMusicEdit,
  setSettings as setSettingsEdit,
  setSound as setSoundEdit,
  setTransition as setTransitionEdit,
  slugOf,
  splitClip as splitClipEdit,
  toggleEffect as toggleEffectEdit,
  trimClip as trimClipEdit,
  updateTitle as updateTitleEdit,
} from "@tape-deck/domain";
import type {
  AssetId,
  ProjectSnapshotValue,
  ProjectValue,
  SourceFrames,
  TimelineClipIdValue,
} from "@tape-deck/domain";
import {
  addClipContract,
  addTitleContract,
  applyPresetContract,
  createProjectContract,
  getProjectContract,
  moveClipContract,
  moveTitleContract,
  redoContract,
  removeClipContract,
  removeTitleContract,
  setClipLookContract,
  setEffectParamContract,
  setLookContract,
  setMusicContract,
  setSettingsContract,
  setSoundContract,
  setTransitionContract,
  splitClipContract,
  toggleEffectContract,
  trimClipContract,
  undoContract,
  updateTitleContract,
} from "@tape-deck/domain/contracts";
import { Effect, Option, Result } from "effect";

import { Assets } from "../assets/assets.js";
import { Footage } from "../footage/footage.js";
import { ProjectStore } from "../projects/project-store.js";
import type { HistoryStep, ProjectEdit } from "../projects/project-store.js";

type AssetIdValue = typeof AssetId.Type;

export const overlaysOf = (project: ProjectValue): readonly AssetIdValue[] => [
  ...new Set(
    looksOf(project).flatMap((look) =>
      look.effects.flatMap((effect) => Option.toArray(effect.overlay))
    )
  ),
];

export const snapshotOf = (project: ProjectValue) =>
  Effect.gen(function* snapshotOfEffect() {
    const footage = yield* Footage;
    const assets = yield* Assets;
    const store = yield* ProjectStore;

    const media = yield* footage.media(
      project.clips.map((clip) => clipRefId(clip.source))
    );

    const snapshot: ProjectSnapshotValue = {
      history: yield* store.history(project.id),
      media,
      overlays: yield* assets.overlayPreviews(overlaysOf(project)),
      project,
      timeline: filmTimeline(project, media),
    };

    if (Option.isNone(project.music)) {
      return snapshot;
    }

    const music = yield* assets.musicPreview(project.music.value.assetId);

    return { ...snapshot, music };
  });

const prepareMusic = (project: ProjectValue) =>
  Option.match(project.music, {
    onNone: () => Effect.void,
    onSome: (music) =>
      Assets.use((assets) =>
        assets.prepareMusic(music.assetId).pipe(
          Effect.tapError((failure) => Effect.logWarning(failure.message)),
          Effect.ignore
        )
      ),
  });

const prepareOverlays = (project: ProjectValue) =>
  Assets.use((assets) =>
    Effect.forEach(
      overlaysOf(project),
      (assetId) =>
        assets.prepareOverlay(assetId).pipe(
          Effect.tapError((failure) => Effect.logWarning(failure.message)),
          Effect.ignore
        ),
      { concurrency: 1, discard: true }
    )
  ).pipe(Effect.andThen(prepareMusic(project)));

const lookEdit = <E>(
  projectId: string,
  edit: ProjectEdit<E>,
  overlays: (project: ProjectValue) => readonly AssetIdValue[]
) =>
  Effect.gen(function* lookEditEffect() {
    const store = yield* ProjectStore;
    const assets = yield* Assets;
    const before = yield* store.get(projectId);
    const preview = edit(before);

    if (Result.isSuccess(preview)) {
      const known = new Set(overlaysOf(before));

      yield* assets.check(
        overlays(preview.success).filter((assetId) => !known.has(assetId))
      );
    }

    const saved = yield* store.update(projectId, edit);

    yield* prepareOverlays(saved);

    return yield* snapshotOf(saved);
  });

const plain = (project: ProjectValue) => Result.succeed(project);

export const createProject = implement(
  createProjectContract,
  ({ id, name, settings }) =>
    Effect.gen(function* createProjectHandler() {
      const store = yield* ProjectStore;

      const base = { id: id ?? slugOf(name), name };

      const project = yield* store.create(
        newProject(settings === undefined ? base : { ...base, settings })
      );

      return yield* snapshotOf(project);
    })
);

export const getProject = implement(getProjectContract, ({ projectId }) =>
  ProjectStore.use((store) => store.get(projectId)).pipe(
    Effect.flatMap(snapshotOf)
  )
);

export const addClip = implement(addClipContract, ({ at, clipId, projectId }) =>
  Effect.gen(function* addClipHandler() {
    const store = yield* ProjectStore;
    const footage = yield* Footage;

    yield* store.get(projectId);

    const info = yield* footage.clipInfo(clipId);

    const saved = yield* store.update(projectId, (project) =>
      addClipEdit(project, { at, clipId, durationUs: info.durationUs })
    );

    yield* footage
      .prepare(clipId)
      .pipe(Effect.catch((error) => Effect.logWarning(error.message)));

    return yield* snapshotOf(saved);
  })
);

export const removeClip = implement(
  removeClipContract,
  ({ projectId, timelineClipId }) =>
    ProjectStore.use((store) =>
      store.update(projectId, (project) =>
        removeClipEdit(project, { timelineClipId })
      )
    ).pipe(Effect.flatMap(snapshotOf))
);

export const setLook = implement(setLookContract, ({ look, projectId }) =>
  lookEdit(projectId, (project) => setLookEdit(project, { look }), overlaysOf)
);

export const toggleEffect = implement(
  toggleEffectContract,
  ({ effectId, overlay, projectId }) =>
    lookEdit(
      projectId,
      (project) => plain(toggleEffectEdit(project, { effectId, overlay })),
      overlaysOf
    )
);

export const setEffectParam = implement(
  setEffectParamContract,
  ({ key, projectId, uid, value }) =>
    ProjectStore.use((store) =>
      store.update(projectId, (project) =>
        setEffectParamEdit(project, { key, uid, value })
      )
    ).pipe(Effect.flatMap(snapshotOf))
);

export const applyPreset = implement(
  applyPresetContract,
  ({ preset, projectId }) =>
    lookEdit(
      projectId,
      (project) => plain(applyPresetEdit(project, { preset })),
      () => []
    )
);

const plainEdit = <E>(projectId: string, edit: ProjectEdit<E>) =>
  ProjectStore.use((store) => store.update(projectId, edit)).pipe(
    Effect.flatMap(snapshotOf)
  );

const sourceFramesOf = (
  projectId: string,
  timelineClipId: TimelineClipIdValue
) =>
  Effect.gen(function* sourceFramesEffect() {
    const store = yield* ProjectStore;
    const footage = yield* Footage;
    const project = yield* store.get(projectId);
    const clip = project.clips.find((found) => found.id === timelineClipId);

    if (clip === undefined) {
      return { durationUs: 0, fps: 0 };
    }

    const clipId = clipRefId(clip.source);
    const [known] = yield* footage.media([clipId]);

    if (known?.durationUs !== undefined && known.fps !== undefined) {
      const frames: SourceFrames = {
        durationUs: known.durationUs,
        fps: known.fps,
      };

      return frames;
    }

    const info = yield* footage.clipInfo(clipId);
    const probed: SourceFrames = { durationUs: info.durationUs, fps: info.fps };

    return probed;
  });

export const trimClip = implement(
  trimClipContract,
  ({ inUs, outUs, projectId, timelineClipId }) =>
    Effect.gen(function* trimClipHandler() {
      const source = yield* sourceFramesOf(projectId, timelineClipId);

      return yield* plainEdit(projectId, (project) =>
        trimClipEdit(project, { inUs, outUs, source, timelineClipId })
      );
    })
);

export const splitClip = implement(
  splitClipContract,
  ({ atUs, projectId, timelineClipId }) =>
    Effect.gen(function* splitClipHandler() {
      const source = yield* sourceFramesOf(projectId, timelineClipId);

      return yield* plainEdit(projectId, (project) =>
        splitClipEdit(project, { atUs, source, timelineClipId })
      );
    })
);

export const moveClip = implement(
  moveClipContract,
  ({ projectId, timelineClipId, toIndex }) =>
    plainEdit(projectId, (project) =>
      moveClipEdit(project, { timelineClipId, toIndex })
    )
);

export const setClipLook = implement(
  setClipLookContract,
  ({ look, projectId, timelineClipId }) =>
    lookEdit(
      projectId,
      (project) =>
        setClipLookEdit(project, {
          look: Option.fromNullOr(look),
          timelineClipId,
        }),
      overlaysOf
    )
);

export const setSound = implement(
  setSoundContract,
  ({ gain, projectId, timelineClipId }) =>
    plainEdit(projectId, (project) =>
      setSoundEdit(project, { gain, timelineClipId })
    )
);

export const setSettings = implement(
  setSettingsContract,
  ({ projectId, ...settings }) =>
    plainEdit(projectId, (project) =>
      plain(setSettingsEdit(project, { settings }))
    )
);

export const setTransition = implement(
  setTransitionContract,
  ({ projectId, timelineClipId, transition }) =>
    plainEdit(projectId, (project) =>
      setTransitionEdit(project, { timelineClipId, transition })
    )
);

export const setMusic = implement(
  setMusicContract,
  ({ assetId, gain, projectId }) =>
    Effect.gen(function* setMusicHandler() {
      const store = yield* ProjectStore;
      const assets = yield* Assets;

      if (assetId !== null) {
        yield* store.get(projectId);
        yield* assets.checkMusic(assetId);
      }

      const saved = yield* store.update(projectId, (project) =>
        setMusicEdit(project, { assetId, gain })
      );

      yield* prepareMusic(saved);

      return yield* snapshotOf(saved);
    })
);

export const addTitle = implement(addTitleContract, ({ projectId, ...input }) =>
  plainEdit(projectId, (project) => addTitleEdit(project, input))
);

export const updateTitle = implement(
  updateTitleContract,
  ({ projectId, ...input }) =>
    plainEdit(projectId, (project) => updateTitleEdit(project, input))
);

export const moveTitle = implement(
  moveTitleContract,
  ({ projectId, ...input }) =>
    plainEdit(projectId, (project) => moveTitleEdit(project, input))
);

export const removeTitle = implement(
  removeTitleContract,
  ({ projectId, titleId }) =>
    plainEdit(projectId, (project) => removeTitleEdit(project, { titleId }))
);

const historyStep = (projectId: string, direction: HistoryStep) =>
  Effect.gen(function* historyStepEffect() {
    const store = yield* ProjectStore;
    const saved = yield* store.step(projectId, direction);

    yield* prepareOverlays(saved);

    return yield* snapshotOf(saved);
  });

export const undo = implement(undoContract, ({ projectId }) =>
  historyStep(projectId, "undo")
);

export const redo = implement(redoContract, ({ projectId }) =>
  historyStep(projectId, "redo")
);
