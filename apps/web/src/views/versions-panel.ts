import { ProjectId, VersionId, VersionsChanged } from "@tape-deck/domain";
import type { VersionSummaryValue } from "@tape-deck/domain";
import { DateTime, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { ServerEvents } from "../client/events.js";
import { SaveVersion } from "../client/save-version.js";
import { ListVersions } from "../client/versions.js";
import { timecode } from "./stage-panel.js";

export const VersionsPanelMessage = UiSchema.TaggedEnum({
  ClickedRestore: { versionId: VersionId },
  FailedSave: { message: Schema.String },
  ReceivedVersions: {},
  SavedVersion: {},
  SubmittedLabel: {},
  UpdatedLabel: { label: Schema.String },
});

export const VersionsPanelEvents = UiSchema.TaggedEnum({
  Restore: { versionId: VersionId },
});

const savedAt = (version: VersionSummaryValue) =>
  DateTime.formatLocal(version.savedAt, {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
  }).toUpperCase();

export const saveCommand = (projectId: typeof ProjectId.Type, label: string) =>
  SaveVersion.make({ label, projectId }).pipe(
    Command.match({
      onFailure: (error) =>
        VersionsPanelMessage.FailedSave({ message: error.message }),
      onSuccess: () => VersionsPanelMessage.SavedVersion(),
    })
  );

export const VersionsPanelNoDeps = Html.component({
  events: VersionsPanelEvents,
  message: VersionsPanelMessage,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
    label: Schema.String,
    saving: Schema.Boolean,
    serial: Schema.Int,
  }),
  name: "VersionsPanel",
  props: Schema.Struct({ projectId: ProjectId }),
  queries: {
    versions: {
      args: ({ model, props }) => ({
        projectId: props.projectId,
        serial: model.serial,
      }),
      query: ListVersions,
    },
  },
}).make({
  init: () => ({ error: null, label: "", saving: false, serial: 0 }),
  subscriptions: ({ props }) => [
    Subscription.make("versions-changed", props.projectId, () =>
      Stream.unwrap(ServerEvents.useSync((events) => events.stream)).pipe(
        Stream.filter(Schema.is(VersionsChanged)),
        Stream.filter((event) => event.projectId === props.projectId),
        Stream.map(() => VersionsPanelMessage.ReceivedVersions())
      )
    ),
  ],
  update: {
    ClickedRestore: ($, { versionId }) =>
      $.emit(VersionsPanelEvents.Restore({ versionId })),
    FailedSave: ($, { message }) => $.evolve({ error: message, saving: false }),
    ReceivedVersions: ($) => $.evolve({ serial: $.model.serial + 1 }),
    SavedVersion: ($) =>
      $.evolve({
        error: null,
        label: "",
        saving: false,
        serial: $.model.serial + 1,
      }),
    SubmittedLabel: ($) =>
      $.model.label.trim() === "" || $.model.saving
        ? $.model
        : $.evolve({ error: null, saving: true }).run(
            saveCommand($.props.projectId, $.model.label)
          ),
    UpdatedLabel: ($, { label }) => $.evolve({ label }),
  },
  view: (h, model) => {
    const list = AsyncResult.match(h.queries.versions, {
      onFailure: ({ cause }) =>
        h.p.class("alert").attr("role", "alert").children(String(cause)),
      onInitial: () => h.p.class("hint").children("Loading versions…"),
      onSuccess: ({ value }) =>
        value.length === 0
          ? h.p
              .class("hint")
              .children(
                "No versions yet. Agents save one when they finish; save your own with a label."
              )
          : h.ul
              .attr("aria-label", "Versions")
              .class("versions")
              .children(
                value.map((version) =>
                  h.li.key(version.id).children(
                    h.span
                      .class("version-label")
                      .children(
                        h.span
                          .class("num")
                          .children(String(version.number).padStart(4, "0")),
                        ` ${version.label}`
                      ),
                    h.span
                      .class("hint")
                      .children(
                        `${savedAt(version)} · ${version.clips} CLIPS · ${timecode(version.filmUs)}`
                      ),
                    h.button
                      .attr("type", "button")
                      .attr("aria-label", `Restore ${version.label}`)
                      .class("restore")
                      .on(
                        "click",
                        VersionsPanelMessage.ClickedRestore({
                          versionId: version.id,
                        })
                      )
                      .children("RESTORE")
                  )
                )
              ),
    });

    return h.section.attr("aria-label", "Versions").children(
      h.h2.class("hdr").children("VERSIONS"),
      h.form
        .class("version-form")
        .attr("aria-label", "Save a version")
        .on("submit", VersionsPanelMessage.SubmittedLabel())
        .children(
          h.input
            .attrs({
              "aria-label": "Version label",
              autocomplete: "off",
              maxlength: "120",
              placeholder: "LABEL",
            })
            .class("filter")
            .value(model.label)
            .on("input", ({ value }) =>
              VersionsPanelMessage.UpdatedLabel({ label: value })
            ),
          h.button
            .attr("type", "submit")
            .disabled(model.saving || model.label.trim() === "")
            .children(model.saving ? "SAVING…" : "SAVE VERSION")
        ),
      model.error !== null &&
        h.p.class("alert").attr("role", "alert").children(model.error),
      list
    );
  },
});

export const VersionsPanel = VersionsPanelNoDeps.pipe(
  Component.provide(ListVersions.layer),
  Component.provide(SaveVersion.layer)
);
