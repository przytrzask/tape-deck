import { Micros, ProjectId, ProjectSnapshot } from "@tape-deck/domain";
import { Effect, Match } from "effect";
import { Command } from "effect/ui";

import { Edit } from "./edit.js";
import { RequestFailed } from "./request-failed.js";
import { TapeDeckRpc } from "./rpc.js";

const micros = (us: number) => Micros.make(Math.max(0, Math.round(us)));

const failed = (cause: { readonly message: string }) =>
  new RequestFailed({ message: cause.message });

export class SendEdit extends Command.Service<SendEdit>()(
  "tape-deck/SendEdit",
  {
    args: { edit: Edit, projectId: ProjectId },
    error: RequestFailed,
    mode: "queue",
    success: ProjectSnapshot,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* sendEditCommand() {
      const rpc = yield* TapeDeckRpc;

      return ({ edit, projectId }) =>
        Match.value(edit).pipe(
          Match.tagsExhaustive({
            AddClip: ({ clipId }) => rpc.addClip({ clipId, projectId }),
            ApplyPreset: ({ preset }) => rpc.applyPreset({ preset, projectId }),
            MoveClip: ({ timelineClipId, toIndex }) =>
              rpc.moveClip({ projectId, timelineClipId, toIndex }),
            Redo: () => rpc.redo({ projectId }),
            RemoveClip: ({ timelineClipId }) =>
              rpc.removeClip({ projectId, timelineClipId }),
            RestoreVersion: ({ versionId }) =>
              rpc.restoreVersion({ projectId, versionId }),
            SetClipLook: ({ look, timelineClipId }) =>
              rpc.setClipLook({ look, projectId, timelineClipId }),
            SetEffectParam: ({ key, uid, value }) =>
              rpc.setEffectParam({ key, projectId, uid, value }),
            SetLook: ({ look }) => rpc.setLook({ look, projectId }),
            SetMusic: ({ assetId, gain }) =>
              rpc.setMusic(
                gain === null
                  ? { assetId, projectId }
                  : { assetId, gain, projectId }
              ),
            SetSettings: ({ _tag, ...settings }) =>
              rpc.setSettings({ ...settings, projectId }),
            SetSound: ({ gain, timelineClipId }) =>
              rpc.setSound(
                timelineClipId === null
                  ? { gain, projectId }
                  : { gain, projectId, timelineClipId }
              ),
            SetTransition: ({ timelineClipId, transition }) =>
              rpc.setTransition(
                timelineClipId === null
                  ? { projectId, transition }
                  : { projectId, timelineClipId, transition }
              ),
            SplitClip: ({ atUs, timelineClipId }) =>
              rpc.splitClip({ atUs: micros(atUs), projectId, timelineClipId }),
            ToggleEffect: ({ effectId, overlay }) =>
              rpc.toggleEffect(
                overlay === null
                  ? { effectId, projectId }
                  : { effectId, overlay, projectId }
              ),
            TrimClip: ({ inUs, outUs, timelineClipId }) =>
              rpc.trimClip({
                inUs: micros(inUs),
                outUs: micros(outUs),
                projectId,
                timelineClipId,
              }),
            Undo: () => rpc.undo({ projectId }),
          }),
          Effect.mapError(failed)
        );
    })
  );
}
