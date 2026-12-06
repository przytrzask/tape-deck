import {
  ProjectId,
  clipRefId,
  findInstance,
  planProject,
} from "@tape-deck/domain";
import type {
  ProjectSnapshotValue,
  ProjectValue,
  ServerEventValue,
} from "@tape-deck/domain";
import { Match, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Mount, Subscription } from "effect/ui";
import { Html } from "effect/ui/html";

import { Edits } from "../client/edit.js";
import type { EditValue } from "../client/edit.js";
import { ServerEvents } from "../client/events.js";
import { LoadProject } from "../client/load-project.js";
import { ListOverlays } from "../client/overlays.js";
import { SendEdit } from "../client/send-edit.js";
import { EngineStage } from "../features/stage/engine-stage.js";
import type { StageEventValue } from "../features/stage/engine-stage.js";
import {
  EditorEvents,
  EditorMessage,
  EditorModel,
  initialEditor,
  localProject,
} from "./editor-state.js";
import type { EditorModelValue } from "./editor-state.js";
import { FootagePanel } from "./footage-panel.js";
import {
  chainChips,
  effectDescription,
  effectList,
  looksList,
  paramsPanel,
} from "./rack.js";
import { timelineStrip, transport } from "./stage-panel.js";

const EditorDef = Html.component({
  events: EditorEvents,
  message: EditorMessage,
  model: EditorModel,
  name: "Editor",
  props: Schema.Struct({ projectId: ProjectId }),
  queries: { overlays: { args: () => ({}), query: ListOverlays } },
});

const loadCommand = (projectId: typeof ProjectId.Type) =>
  LoadProject.make({ projectId }).pipe(
    Command.match({
      onFailure: (error) =>
        EditorMessage.FailedLoad({ message: error.message }),
      onSuccess: (snapshot) => EditorMessage.LoadedProject({ snapshot }),
    })
  );

const sendCommand = (projectId: typeof ProjectId.Type, edit: EditValue) =>
  SendEdit.make({ edit, projectId }).pipe(
    Command.match({
      onFailure: (error) =>
        EditorMessage.FailedEdit({ message: error.message }),
      onSuccess: (snapshot) => EditorMessage.SavedEdit({ snapshot }),
    })
  );

const adopt = (
  model: EditorModelValue,
  snapshot: ProjectSnapshotValue
): EditorModelValue["server"] =>
  model.server !== null &&
  snapshot.project.revision < model.server.project.revision
    ? model.server
    : snapshot;

const needsReload = (model: EditorModelValue, event: ServerEventValue) => {
  const { server } = model;

  if (server === null || model.pending.length > 0) {
    return false;
  }

  return Match.value(event).pipe(
    Match.tagsExhaustive({
      JobProgress: ({ job }) =>
        job.state === "done" &&
        (server.media.some((media) => media.clipId === job.subject) ||
          server.overlays.some((overlay) => overlay.assetId === job.subject)),
      ProjectChanged: ({ projectId, revision }) =>
        projectId === server.project.id && revision > server.project.revision,
    })
  );
};

const stageUpdate = (
  model: EditorModelValue,
  event: StageEventValue
): EditorModelValue =>
  Match.value(event).pipe(
    Match.tagsExhaustive({
      Ended: ({ atUs }) => ({ ...model, playheadUs: atUs, playing: false }),
      Lost: ({ message }) => ({
        ...model,
        playing: false,
        stage: "lost" as const,
        stageMessage: message,
      }),
      Playhead: ({ atUs }) => ({ ...model, playheadUs: atUs }),
      Started: () => ({
        ...model,
        stage: "running" as const,
        stageMessage: "",
      }),
      Stats: ({ fps, height, ms, width }) => ({
        ...model,
        stats: { fps, height, ms, width },
      }),
    })
  );

const stageArgs = (
  model: EditorModelValue,
  project: ProjectValue,
  server: ProjectSnapshotValue
) => ({
  aspect: project.settings.aspect,
  overlays: server.overlays.flatMap((overlay) =>
    overlay.previewUrl === undefined
      ? []
      : [{ key: overlay.assetId, url: overlay.previewUrl }]
  ),
  plan: planProject(project, server.media),
  playing: model.playing,
  quality: model.quality,
  seek: model.seek,
  sources: server.media.flatMap((media) =>
    media.previewUrl === undefined
      ? []
      : [{ key: media.clipId, url: media.previewUrl }]
  ),
});

const statsText = (model: EditorModelValue) =>
  model.stats === null
    ? ""
    : `${model.stats.width}×${model.stats.height} · ${Math.round(model.stats.fps)} FPS · ${model.stats.ms.toFixed(1)} MS`;

const saveState = (model: EditorModelValue) =>
  `r${model.server?.project.revision ?? 0} · ${model.pending.length > 0 ? "SAVING" : "SAVED"}`;

const header = EditorDef.fragment(
  (h, model: EditorModelValue, project: ProjectValue | undefined) =>
    h.header
      .class("masthead")
      .children(
        h.button
          .attr("type", "button")
          .class("back")
          .on("click", EditorMessage.ClickedBack())
          .children("◀ PROJECTS"),
        h.h1
          .class("title")
          .children(project === undefined ? "LOADING…" : project.name),
        h.span.class("hint").children(saveState(model)),
        model.error !== null &&
          h.span
            .class("alert")
            .attr("role", "alert")
            .children(
              model.error,
              h.button
                .attr("type", "button")
                .class("x")
                .attr("aria-label", "Dismiss")
                .on("click", EditorMessage.DismissedError())
                .children("×")
            )
      )
);

const stageView = EditorDef.fragment(
  (
    h,
    model: EditorModelValue,
    project: ProjectValue | undefined,
    server: ProjectSnapshotValue | null
  ) =>
    h.div.class("stage").children(
      project === undefined || server === null
        ? h.p.class("hint").children("Loading the project…")
        : h.canvas
            .class("view")
            .attr("aria-label", "Preview")
            .onMount(
              EngineStage(stageArgs(model, project, server)).pipe(
                Mount.map((event) => EditorMessage.ReceivedStage({ event }))
              )
            ),
      h.div.class("hud").children(statsText(model)),
      model.stage === "lost" &&
        h.div.class("error").attr("role", "alert").children(model.stageMessage),
      project?.clips.length === 0 &&
        h.p.class("empty").children("ADD CLIPS FROM THE FOOTAGE PANEL →")
    )
);

export const EditorNoDeps = EditorDef.make({
  init: ($) => $.set(initialEditor).run(loadCommand($.props.projectId)),
  subscriptions: ({ props }) => [
    Subscription.make("server-events", props.projectId, () =>
      Stream.unwrap(ServerEvents.useSync((events) => events.stream)).pipe(
        Stream.map((event) => EditorMessage.ReceivedServerEvent({ event }))
      )
    ),
  ],
  update: {
    ChangedQuality: ($, { quality }) => $.evolve({ quality }),
    ClickedBack: ($) => $.emit(EditorEvents.Closed()),
    ClickedChip: ($, { uid }) => $.evolve({ selected: uid }),
    ClickedPlay: ($) => $.evolve({ playing: !$.model.playing }),
    DismissedError: ($) => $.evolve({ error: null }),
    FailedEdit: ($, { message }) => {
      const pending = $.model.pending.slice(1);
      const failed = $.evolve({ error: message, pending });

      return pending.length === 0
        ? failed.run(loadCommand($.props.projectId))
        : failed;
    },
    FailedLoad: ($, { message }) => $.evolve({ error: message }),
    HoveredEffect: ($, { effectId }) => $.evolve({ hover: effectId }),
    LoadedProject: ($, { snapshot }) =>
      $.model.pending.length === 0
        ? $.evolve({ server: adopt($.model, snapshot) })
        : $.model,
    MovedParam: ($, { key, uid, value }) =>
      $.evolve({
        drafts: [Edits.SetEffectParam.make({ key, uid, value })],
      }),
    ReceivedServerEvent: ($, { event }) =>
      needsReload($.model, event)
        ? $.evolve({}).run(loadCommand($.props.projectId))
        : $.model,
    ReceivedStage: ($, { event }) => stageUpdate($.model, event),
    RequestedEdit: ($, { edit }) =>
      $.evolve({ drafts: [], pending: [...$.model.pending, edit] }).run(
        sendCommand($.props.projectId, edit)
      ),
    SavedEdit: ($, { snapshot }) =>
      $.evolve({
        pending: $.model.pending.slice(1),
        server: adopt($.model, snapshot),
      }),
    ScrubbedTo: ($, { atUs }) =>
      $.evolve({
        playheadUs: atUs,
        seek: { atUs, serial: $.model.seek.serial + 1 },
      }),
    UpdatedFilter: ($, { text }) => $.evolve({ filter: text }),
  },
  view: (h, model) => {
    const project = localProject(model);
    const look = project?.look ?? { effects: [] };

    const filmUs =
      project === undefined
        ? 0
        : planProject(project, model.server?.media ?? []).durationUs;

    const selectedEffect =
      model.selected === null
        ? undefined
        : findInstance(look, model.selected)?.effectId;

    const overlays = AsyncResult.match(h.queries.overlays, {
      onFailure: ({ cause }) => ({
        list: [],
        note: `Overlay videos unavailable: ${String(cause)}`,
      }),
      onInitial: () => ({ list: [], note: "Loading overlay videos…" }),
      onSuccess: ({ value }) => ({ list: value, note: null }),
    });

    return h.div.class("editor").children(
      header(h, model, project),
      h.div.class("deck").children(
        h.aside.class("left").children(
          h.h2.class("hdr").children("TAPE EFFECTS"),
          h.input
            .attrs({
              "aria-label": "Filter effects",
              autocomplete: "off",
              placeholder: "FILTER",
            })
            .class("filter")
            .value(model.filter)
            .on("input", ({ value }) =>
              EditorMessage.UpdatedFilter({ text: value })
            ),
          effectList(h, look, model.filter, overlays.list[0]?.id ?? null),
          h.h2.class("hdr").children("LOOKS"),
          looksList(h)
        ),
        h.main
          .class("center")
          .children(
            stageView(h, model, project, model.server),
            transport(h, model, filmUs),
            chainChips(h, look, model.selected),
            effectDescription(h, model.hover ?? selectedEffect),
            project !== undefined &&
              timelineStrip(h, project, model.server?.media ?? [])
          ),
        h.aside.class("right").children(
          FootagePanel(h, {
            onEmit: {
              Picked: ({ clipId, durationUs }) =>
                EditorMessage.RequestedEdit({
                  edit: Edits.AddClip.make({ clipId, durationUs }),
                }),
            },
            props: {
              used: (project?.clips ?? []).map((clip) =>
                clipRefId(clip.source)
              ),
            },
          }),
          paramsPanel(h, look, model.selected, overlays)
        )
      )
    );
  },
});

export const Editor = EditorNoDeps.pipe(
  Component.provide(LoadProject.layer),
  Component.provide(SendEdit.layer),
  Component.provide(ListOverlays.layer)
);
