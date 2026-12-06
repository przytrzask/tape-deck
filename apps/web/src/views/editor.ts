import {
  ProjectId,
  clipRefId,
  filmLengthUs,
  findInstance,
  planProject,
} from "@tape-deck/domain";
import type {
  ProjectSnapshotValue,
  ProjectValue,
  ServerEventValue,
} from "@tape-deck/domain";
import { Match, Option, Result, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Mount, Subscription } from "effect/ui";
import { Html, HtmlCommand, HtmlSubscription } from "effect/ui/html";

import { Edits, applyEdit } from "../client/edit.js";
import type { EditValue } from "../client/edit.js";
import { ServerEvents } from "../client/events.js";
import { LoadProject } from "../client/load-project.js";
import { ListMusic } from "../client/music.js";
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
  savedOrPending,
} from "./editor-state.js";
import type { EditorModelValue } from "./editor-state.js";
import { ExportPanel } from "./export-panel.js";
import { FootagePanel } from "./footage-panel.js";
import { musicPanel } from "./music-panel.js";
import type { MusicList } from "./music-panel.js";
import {
  chainChips,
  effectDescription,
  effectList,
  looksList,
  paramsPanel,
} from "./rack.js";
import { settingsPanel } from "./settings.js";
import { transport } from "./stage-panel.js";
import {
  DRAG_SLOP_PX,
  addedOverlay,
  clipStarts,
  dragEdit,
  lookScope,
  ownLookEdit,
  splitAtPlayhead,
  splitResult,
  trimAtPlayhead,
} from "./timeline-model.js";
import { timeline } from "./timeline.js";
import {
  addTitleAtPlayhead,
  titleDragEdit,
  titleTextEdit,
} from "./title-model.js";
import { TitleTextField, titlePanel } from "./title-panel.js";
import { VersionsPanel } from "./versions-panel.js";

const EditorDef = Html.component({
  events: EditorEvents,
  message: EditorMessage,
  model: EditorModel,
  name: "Editor",
  props: Schema.Struct({ projectId: ProjectId }),
  queries: {
    music: { args: () => ({}), query: ListMusic },
    overlays: {
      args: ({ model }) => ({ serial: model.overlaySerial }),
      query: ListOverlays,
    },
  },
});

const loadCommand = (projectId: typeof ProjectId.Type) =>
  LoadProject.make({ projectId }).pipe(
    Command.match({
      onFailure: (error) =>
        EditorMessage.FailedLoad({ message: error.message }),
      onSuccess: (snapshot) => EditorMessage.LoadedProject({ snapshot }),
    })
  );

export const sendCommand = (
  projectId: typeof ProjectId.Type,
  edit: EditValue
) =>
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
          server.overlays.some((overlay) => overlay.assetId === job.subject) ||
          server.music?.assetId === job.subject),
      ProjectChanged: ({ projectId, revision }) =>
        projectId === server.project.id && revision > server.project.revision,
      VersionsChanged: () => false,
    })
  );
};

const refreshesOverlays = (event: ServerEventValue) =>
  Match.value(event).pipe(
    Match.tag(
      "JobProgress",
      ({ job }) =>
        job.state === "done" &&
        (job.kind === "overlay" ||
          (job.kind === "thumbnails" && job.subject === "overlays"))
    ),
    Match.orElse(() => false)
  );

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
  gains: project.clips.map((clip) => ({
    clipId: clip.id,
    gain: Option.getOrElse(clip.sound, () => project.clipSound),
  })),
  music: Option.match(project.music, {
    onNone: () => null,
    onSome: ({ assetId, gain }) =>
      server.music?.assetId === assetId && server.music.previewUrl !== undefined
        ? {
            durationUs: server.music.durationUs ?? 0,
            gain,
            url: server.music.previewUrl,
          }
        : null,
  }),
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

const listOf = <A, E>(
  result: AsyncResult.AsyncResult<readonly A[], E>,
  what: string
) => {
  const empty: readonly A[] = [];

  return AsyncResult.match(result, {
    onFailure: ({ cause }) => ({
      list: empty,
      note: `${what} unavailable: ${String(cause)}`,
    }),
    onInitial: () => ({
      list: empty,
      note: `Loading ${what.toLowerCase()}…`,
    }),
    onSuccess: ({ value }) => ({ list: value, note: null }),
  });
};

const filmPanels = EditorDef.fragment(
  (
    h,
    model: EditorModelValue,
    project: ProjectValue | undefined,
    music: MusicList
  ) =>
    project === undefined
      ? []
      : [
          settingsPanel(h, project, model.selectedClip),
          musicPanel(h, project, model.server?.music, music),
        ]
);

const timelineOf = EditorDef.fragment(
  (h, model: EditorModelValue, project: ProjectValue) =>
    timeline(
      h,
      model,
      project,
      model.server?.media ?? [],
      model.server?.history ?? { redo: 0, undo: 0 },
      model.server?.music
    )
);

const FALLBACK_US_PER_PX = 10_000;

const send = (
  model: EditorModelValue,
  projectId: typeof ProjectId.Type,
  edit: EditValue
) => ({
  model: { ...model, drafts: [], pending: [...model.pending, edit] },
  run: sendCommand(projectId, edit),
});

const pressedClip = (
  model: EditorModelValue,
  press: {
    readonly part: "in" | "out" | "body";
    readonly timelineClipId: typeof Edits.RemoveClip.Type.timelineClipId;
    readonly x: number;
  }
): EditorModelValue => {
  const project = localProject(model);

  const durationUs = project === undefined ? 0 : clipStarts(project).durationUs;

  return {
    ...model,
    drag: {
      moved: false,
      part: press.part,
      startX: press.x,
      timelineClipId: press.timelineClipId,
      usPerPx:
        model.trackWidth > 0 && durationUs > 0
          ? durationUs / model.trackWidth
          : FALLBACK_US_PER_PX,
    },
    selectedClip: press.timelineClipId,
  };
};

const draggedEdit = (model: EditorModelValue, x: number) => {
  const base = savedOrPending(model);

  return model.drag === null || base === undefined
    ? undefined
    : dragEdit(base, model.server?.media ?? [], model.drag, x);
};

const draggedClip = (model: EditorModelValue, x: number): EditorModelValue => {
  if (model.drag === null) {
    return model;
  }

  const moved =
    model.drag.moved || Math.abs(x - model.drag.startX) >= DRAG_SLOP_PX;

  if (!moved) {
    return model;
  }

  const edit = draggedEdit(model, x);

  return {
    ...model,
    drafts: edit === undefined ? [] : [edit],
    drag: { ...model.drag, moved },
  };
};

const titlePanelOf = EditorDef.fragment(
  (h, model: EditorModelValue, project: ProjectValue | undefined) =>
    project === undefined ? undefined : titlePanel(h, model, project)
);

const pressedTitle = (
  model: EditorModelValue,
  press: {
    readonly part: "in" | "out" | "body";
    readonly titleId: typeof Edits.RemoveTitle.Type.titleId;
    readonly x: number;
  }
): EditorModelValue => {
  const project = localProject(model);
  const filmUs = project === undefined ? 0 : filmLengthUs(project);

  return {
    ...model,
    cutMenu: null,
    selectedTitle: press.titleId,
    titleDrag: {
      moved: false,
      part: press.part,
      startX: press.x,
      titleId: press.titleId,
      usPerPx:
        model.trackWidth > 0 && filmUs > 0
          ? filmUs / model.trackWidth
          : FALLBACK_US_PER_PX,
    },
  };
};

const titleDraggedEdit = (model: EditorModelValue, x: number) => {
  const base = savedOrPending(model);

  return model.titleDrag === null || base === undefined
    ? undefined
    : titleDragEdit(base, model.titleDrag, x, model.playheadUs);
};

const draggedTitle = (model: EditorModelValue, x: number): EditorModelValue => {
  if (model.titleDrag === null) {
    return model;
  }

  const moved =
    model.titleDrag.moved ||
    Math.abs(x - model.titleDrag.startX) >= DRAG_SLOP_PX;

  if (!moved) {
    return model;
  }

  const edit = titleDraggedEdit(model, x);

  return {
    ...model,
    drafts: edit === undefined ? [] : [edit],
    titleDrag: { ...model.titleDrag, moved },
  };
};

const focusTitleText = [
  HtmlCommand.focus(TitleTextField, () => Component.noop),
  HtmlCommand.select(TitleTextField, () => Component.noop),
] as const;

export const EditorNoDeps = EditorDef.make({
  init: ($) => $.set(initialEditor).run(loadCommand($.props.projectId)),
  subscriptions: ({ props }) => [
    Subscription.make("server-events", props.projectId, () =>
      Stream.unwrap(ServerEvents.useSync((events) => events.stream)).pipe(
        Stream.map((event) => EditorMessage.ReceivedServerEvent({ event }))
      )
    ),
    HtmlSubscription.shortcuts([
      {
        key: "z",
        message: EditorMessage.PressedRedo(),
        mod: true,
        shift: true,
      },
      {
        key: "Z",
        message: EditorMessage.PressedRedo(),
        mod: true,
        shift: true,
      },
      {
        key: "z",
        message: EditorMessage.PressedUndo(),
        mod: true,
        shift: false,
      },
      { key: "s", message: EditorMessage.PressedSplit(), shift: false },
      { key: "t", message: EditorMessage.PressedAddTitle(), shift: false },
      { key: "[", message: EditorMessage.PressedTrim({ side: "in" }) },
      { key: "]", message: EditorMessage.PressedTrim({ side: "out" }) },
      { key: "Escape", message: EditorMessage.ClosedCutMenu() },
    ]),
  ],
  update: {
    CancelledDrag: ($) => $.evolve({ drafts: [], drag: null }),
    CancelledTitleDrag: ($) => $.evolve({ drafts: [], titleDrag: null }),
    ClickedTitle: ($, { titleId }) =>
      $.evolve({ cutMenu: null, selectedTitle: titleId }),
    ClickedTitleTrack: ($) =>
      $.model.titleDrag === null
        ? $.evolve({ cutMenu: null, selectedTitle: null, titleText: null })
        : $.model,
    CommittedTitleText: ($, { text, titleId }) => {
      const base = savedOrPending($.model);

      const edit =
        base === undefined ? undefined : titleTextEdit(base, titleId, text);

      if (edit === undefined) {
        return $.evolve({ drafts: [], titleText: null });
      }

      const sent = send(
        { ...$.model, titleText: null },
        $.props.projectId,
        edit
      );

      return $.set(sent.model).run(sent.run);
    },
    DraggedTitle: ($, { x }) => draggedTitle($.model, x),
    PressedAddTitle: ($) => {
      const project = localProject($.model);

      if (project === undefined) {
        return $.model;
      }

      return Result.match(addTitleAtPlayhead(project, $.model.playheadUs), {
        onFailure: (message) => $.evolve({ notice: message }),
        onSuccess: ({ edit, titleId }) => {
          const sent = send($.model, $.props.projectId, edit);

          return $.set({
            ...sent.model,
            cutMenu: null,
            notice: null,
            selectedTitle: titleId,
            titleText: null,
          }).run(sent.run, ...focusTitleText);
        },
      });
    },
    PressedTitle: ($, press) => pressedTitle($.model, press),
    ReleasedTitle: ($, { x }) => {
      const moved = draggedTitle($.model, x);

      if (moved.titleDrag === null || !moved.titleDrag.moved) {
        return $.evolve({ titleDrag: null });
      }

      const edit = titleDraggedEdit(moved, x);

      if (edit === undefined) {
        return $.evolve({ drafts: [], titleDrag: null });
      }

      const sent = send({ ...moved, titleDrag: null }, $.props.projectId, edit);

      return $.set(sent.model).run(sent.run);
    },
    TypedTitle: ($, { text, titleId }) => {
      const base = savedOrPending($.model);

      const edit =
        base === undefined ? undefined : titleTextEdit(base, titleId, text);

      return $.evolve({
        drafts: edit === undefined ? [] : [edit],
        titleText: { text, titleId },
      });
    },
    ChangedQuality: ($, { quality }) => $.evolve({ quality }),
    ClickedBack: ($) => $.emit(EditorEvents.Closed()),
    ClickedChip: ($, { uid }) =>
      $.evolve({
        overlaySearch: uid === $.model.selected ? $.model.overlaySearch : "",
        selected: uid,
      }),
    ClickedClip: ($, { timelineClipId }) =>
      $.evolve({
        cutMenu: null,
        selectedClip: timelineClipId,
        selectedTitle: null,
        titleText: null,
      }),
    ClickedCut: ($, { timelineClipId }) =>
      $.evolve({
        cutMenu: $.model.cutMenu === timelineClipId ? null : timelineClipId,
      }),
    ClosedCutMenu: ($) => $.evolve({ cutMenu: null }),
    ClickedPlay: ($) => $.evolve({ notice: null, playing: !$.model.playing }),
    ClickedTrack: ($) => $.evolve({ cutMenu: null, selectedClip: null }),
    DraggedClip: ($, { x }) => draggedClip($.model, x),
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
    MeasuredTrack: ($, { width }) => $.evolve({ trackWidth: width }),
    PressedClip: ($, press) => pressedClip($.model, press),
    PressedRedo: ($) => {
      const sent = send($.model, $.props.projectId, Edits.Redo.make({}));

      return $.set(sent.model).run(sent.run);
    },
    PressedSplit: ($) => {
      const project = localProject($.model);

      if (project === undefined) {
        return $.model;
      }

      const media = $.model.server?.media ?? [];

      return Result.match(splitAtPlayhead(project, media, $.model.playheadUs), {
        onFailure: (message) => $.evolve({ error: message }),
        onSuccess: (edit) => {
          const sent = send($.model, $.props.projectId, edit);

          return $.set({
            ...sent.model,
            selectedClip: splitResult(project, applyEdit(project, edit)),
          }).run(sent.run);
        },
      });
    },
    PressedTrim: ($, { side }) => {
      const project = localProject($.model);

      if (project === undefined) {
        return $.model;
      }

      return Result.match(
        trimAtPlayhead(
          project,
          $.model.server?.media ?? [],
          $.model.playheadUs,
          side
        ),
        {
          onFailure: (message) => $.evolve({ notice: message }),
          onSuccess: ({ edit, playheadUs }) => {
            const sent = send($.model, $.props.projectId, edit);
            const trimmed = { ...sent.model, notice: null };

            return $.set(
              playheadUs === $.model.playheadUs
                ? trimmed
                : {
                    ...trimmed,
                    playheadUs,
                    seek: { atUs: playheadUs, serial: $.model.seek.serial + 1 },
                  }
            ).run(sent.run);
          },
        }
      );
    },
    PressedUndo: ($) => {
      const sent = send($.model, $.props.projectId, Edits.Undo.make({}));

      return $.set(sent.model).run(sent.run);
    },
    ReleasedClip: ($, { x }) => {
      const moved = draggedClip($.model, x);

      if (moved.drag === null || !moved.drag.moved) {
        return $.evolve({ drag: null });
      }

      const edit = draggedEdit(moved, x);

      if (edit === undefined) {
        return $.evolve({ drafts: [], drag: null });
      }

      const sent = send({ ...moved, drag: null }, $.props.projectId, edit);

      return $.set(sent.model).run(sent.run);
    },
    LoadedProject: ($, { snapshot }) =>
      $.model.pending.length === 0
        ? $.evolve({ server: adopt($.model, snapshot) })
        : $.model,
    MovedParam: ($, { key, uid, value }) =>
      $.evolve({
        drafts: [Edits.SetEffectParam.make({ key, uid, value })],
      }),
    PickedTransition: ($, { timelineClipId, transition }) => {
      const sent = send(
        { ...$.model, cutMenu: null },
        $.props.projectId,
        Edits.SetTransition.make({ timelineClipId, transition })
      );

      return $.set(sent.model).run(sent.run);
    },
    ReceivedServerEvent: ($, { event }) => {
      const model = refreshesOverlays(event)
        ? { ...$.model, overlaySerial: $.model.overlaySerial + 1 }
        : $.model;

      return needsReload($.model, event)
        ? $.set(model).run(loadCommand($.props.projectId))
        : model;
    },
    ReceivedStage: ($, { event }) => stageUpdate($.model, event),
    RequestedEdit: ($, { edit }) => {
      const before = savedOrPending($.model);
      const sent = send($.model, $.props.projectId, edit);

      const added =
        before === undefined
          ? null
          : addedOverlay(before, applyEdit(before, edit), $.model.selectedClip);

      return $.set(
        added === null
          ? sent.model
          : { ...sent.model, overlaySearch: "", selected: added }
      ).run(sent.run);
    },
    SavedEdit: ($, { snapshot }) =>
      $.evolve({
        pending: $.model.pending.slice(1),
        server: adopt($.model, snapshot),
      }),
    ScrubbedTo: ($, { atUs }) =>
      $.evolve({
        notice: null,
        playheadUs: atUs,
        seek: { atUs, serial: $.model.seek.serial + 1 },
      }),
    UpdatedFilter: ($, { text }) => $.evolve({ filter: text }),
    UpdatedOverlaySearch: ($, { text }) => $.evolve({ overlaySearch: text }),
  },
  view: (h, model) => {
    const project = localProject(model);
    const scope = lookScope(project, model.selectedClip);
    const { look } = scope;

    const ownLook =
      project === undefined || scope.clip === undefined
        ? undefined
        : ownLookEdit(project, scope.clip);

    const filmUs =
      project === undefined
        ? 0
        : planProject(project, model.server?.media ?? []).durationUs;

    const selectedEffect =
      model.selected === null
        ? undefined
        : findInstance(look, model.selected)?.effectId;

    const music = listOf(h.queries.music, "Music");

    const overlays = {
      ...listOf(h.queries.overlays, "Overlay videos"),
      search: model.overlaySearch,
    };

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
          effectList(h, scope, model.filter, overlays.list[0]?.id ?? null),
          h.h2.class("hdr").children("LOOKS"),
          looksList(h, scope)
        ),
        h.main
          .class("center")
          .children(
            stageView(h, model, project, model.server),
            transport(h, model, filmUs),
            chainChips(h, scope, model.selected, ownLook, overlays.list),
            effectDescription(h, model.hover ?? selectedEffect)
          ),
        h.aside.class("right").children(
          titlePanelOf(h, model, project),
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
          paramsPanel(h, scope, model.selected, overlays),
          filmPanels(h, model, project, music),
          ExportPanel(h, { props: { projectId: h.props.projectId } }),
          VersionsPanel(h, {
            onEmit: {
              Restore: ({ versionId }) =>
                EditorMessage.RequestedEdit({
                  edit: Edits.RestoreVersion.make({ versionId }),
                }),
            },
            props: { projectId: h.props.projectId },
          })
        )
      ),
      project !== undefined && timelineOf(h, model, project)
    );
  },
});

export const Editor = EditorNoDeps.pipe(
  Component.provide(LoadProject.layer),
  Component.provide(SendEdit.layer),
  Component.provide(ListOverlays.layer),
  Component.provide(ListMusic.layer)
);
