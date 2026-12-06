import { Job, JobProgress, ProjectId } from "@tape-deck/domain";
import type { ExportSummaryValue, JobValue } from "@tape-deck/domain";
import { Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { CancelJob } from "../client/cancel-job.js";
import { ServerEvents } from "../client/events.js";
import { ListExports } from "../client/exports.js";
import { StartExport } from "../client/start-export.js";
import { timecode } from "./stage-panel.js";

export const ExportPanelMessage = UiSchema.TaggedEnum({
  ClickedCancel: {},
  ClickedExport: {},
  FailedRequest: { message: Schema.String },
  ReceivedJob: { job: Job },
});

const COPY_END = 0.2;

const RENDER_END = 0.9;

const isActive = (job: JobValue | null) =>
  job !== null && (job.state === "queued" || job.state === "running");

export const exportStage = (job: JobValue) => {
  if (job.state === "queued") {
    return "WAITING FOR THE EXPORT BEFORE IT";
  }

  if (job.message !== undefined) {
    return "WAITING";
  }

  if (job.progress < COPY_END) {
    return "EXPORT COPIES";
  }

  return job.progress < RENDER_END ? "RENDERING FRAMES" : "MIXING SOUND";
};

const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

const resolutionOf = (summary: ExportSummaryValue) =>
  summary.height >= 2160 || summary.width >= 2160 ? "4K" : "1080p";

export const startCommand = (projectId: typeof ProjectId.Type) =>
  StartExport.make({ projectId }).pipe(
    Command.match({
      onFailure: (error) =>
        ExportPanelMessage.FailedRequest({ message: error.message }),
      onSuccess: (job) => ExportPanelMessage.ReceivedJob({ job }),
    })
  );

const cancelCommand = (job: JobValue) =>
  CancelJob.make({ jobId: job.id }).pipe(
    Command.match({
      onFailure: (error) =>
        ExportPanelMessage.FailedRequest({ message: error.message }),
      onSuccess: (cancelled) =>
        ExportPanelMessage.ReceivedJob({ job: cancelled }),
    })
  );

export const ExportPanelNoDeps = Html.component({
  message: ExportPanelMessage,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
    job: Schema.NullOr(Job),
    serial: Schema.Int,
    starting: Schema.Boolean,
  }),
  name: "ExportPanel",
  props: Schema.Struct({ projectId: ProjectId }),
  queries: {
    exports: {
      args: ({ model, props }) => ({
        projectId: props.projectId,
        serial: model.serial,
      }),
      query: ListExports,
    },
  },
}).make({
  init: () => ({ error: null, job: null, serial: 0, starting: false }),
  subscriptions: ({ props }) => [
    Subscription.make("export-jobs", props.projectId, () =>
      Stream.unwrap(ServerEvents.useSync((events) => events.stream)).pipe(
        Stream.filter(Schema.is(JobProgress)),
        Stream.filter(
          (event) =>
            event.job.kind === "export" && event.job.subject === props.projectId
        ),
        Stream.map((event) =>
          ExportPanelMessage.ReceivedJob({ job: event.job })
        )
      )
    ),
  ],
  update: {
    ClickedCancel: ($) =>
      $.model.job === null || !isActive($.model.job)
        ? $.model
        : $.evolve({ error: null }).run(cancelCommand($.model.job)),
    ClickedExport: ($) =>
      $.model.starting || isActive($.model.job)
        ? $.model
        : $.evolve({ error: null, starting: true }).run(
            startCommand($.props.projectId)
          ),
    FailedRequest: ($, { message }) =>
      $.evolve({ error: message, starting: false }),
    ReceivedJob: ($, { job }) => {
      const current = $.model.job;

      if (current !== null && current.id === job.id && !isActive(current)) {
        return $.model;
      }

      return $.evolve({
        job,
        serial: job.state === "done" ? $.model.serial + 1 : $.model.serial,
        starting: false,
      });
    },
  },
  view: (h, model) => {
    const { job } = model;
    const running = isActive(job);

    const list = AsyncResult.match(h.queries.exports, {
      onFailure: ({ cause }) =>
        h.p.class("alert").attr("role", "alert").children(String(cause)),
      onInitial: () => h.p.class("hint").children("Loading exports…"),
      onSuccess: ({ value }) =>
        value.length === 0
          ? h.p
              .class("hint")
              .children(
                "No exports yet. The host renders the film from the original footage; you can close this tab while it runs."
              )
          : h.ul
              .attr("aria-label", "Exports")
              .class("versions exports")
              .children(
                value.map((summary) =>
                  h.li
                    .key(summary.name)
                    .children(
                      h.a
                        .attr("href", summary.url)
                        .attr("download", summary.name)
                        .class("version-label")
                        .children(summary.name),
                      h.span
                        .class("hint")
                        .children(
                          `${resolutionOf(summary)} · ${summary.fps} FPS · ${timecode(summary.filmUs)} · ${megabytes(summary.sizeBytes)} · ${Math.round(summary.seconds)} S`
                        )
                    )
                )
              ),
    });

    const progress =
      job === null
        ? false
        : h.div.class("export-job").children(
            h.div
              .attr("role", "progressbar")
              .attr("aria-label", "Export progress")
              .attr("aria-valuemin", "0")
              .attr("aria-valuemax", "100")
              .attr("aria-valuenow", String(Math.round(job.progress * 100)))
              .class("export-bar")
              .children(
                h.span
                  .class("export-fill", job.state)
                  .style({ width: `${Math.round(job.progress * 100)}%` })
              ),
            h.p
              .class("hint")
              .attr("aria-live", "polite")
              .children(
                running
                  ? `${exportStage(job)} · ${Math.round(job.progress * 100)} %`
                  : `EXPORT ${job.state.toUpperCase()}`
              ),
            job.message !== undefined &&
              h.p
                .class(job.state === "failed" ? "alert" : "hint")
                .attr("role", job.state === "failed" ? "alert" : "status")
                .children(job.message)
          );

    return h.section.attr("aria-label", "Export").children(
      h.h2.class("hdr").children("EXPORT"),
      h.div.class("pbtns").children(
        h.button
          .attr("type", "button")
          .disabled(running || model.starting)
          .on("click", ExportPanelMessage.ClickedExport())
          .children(running ? "EXPORTING…" : "EXPORT FILM"),
        running &&
          h.button
            .attr("type", "button")
            .on("click", ExportPanelMessage.ClickedCancel())
            .children("CANCEL")
      ),
      progress,
      model.error !== null &&
        h.p.class("alert").attr("role", "alert").children(model.error),
      list
    );
  },
});

export const ExportPanel = ExportPanelNoDeps.pipe(
  Component.provide(ListExports.layer),
  Component.provide(StartExport.layer),
  Component.provide(CancelJob.layer)
);
