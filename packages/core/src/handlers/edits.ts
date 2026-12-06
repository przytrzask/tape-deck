import { implement } from "@tape-deck/capability/implement";
import {
  addClip as addClipEdit,
  applyPreset as applyPresetEdit,
  clipRefId,
  createProject as newProject,
  looksOf,
  removeClip as removeClipEdit,
  setEffectParam as setEffectParamEdit,
  setLook as setLookEdit,
  slugOf,
  toggleEffect as toggleEffectEdit,
} from "@tape-deck/domain";
import type {
  AssetId,
  ProjectSnapshotValue,
  ProjectValue,
} from "@tape-deck/domain";
import {
  addClipContract,
  applyPresetContract,
  createProjectContract,
  getProjectContract,
  removeClipContract,
  setEffectParamContract,
  setLookContract,
  toggleEffectContract,
} from "@tape-deck/domain/contracts";
import { Effect, Option, Result } from "effect";

import { Assets } from "../assets/assets.js";
import { Footage } from "../footage/footage.js";
import { ProjectStore } from "../projects/project-store.js";
import type { ProjectEdit } from "../projects/project-store.js";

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

    const snapshot: ProjectSnapshotValue = {
      media: yield* footage.media(
        project.clips.map((clip) => clipRefId(clip.source))
      ),
      overlays: yield* assets.overlayPreviews(overlaysOf(project)),
      project,
    };

    return snapshot;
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
  );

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
