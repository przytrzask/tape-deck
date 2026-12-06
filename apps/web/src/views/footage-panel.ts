import { ClipId, Job, TripId } from "@tape-deck/domain";
import type { ClipSummaryValue } from "@tape-deck/domain";
import { Cause, DateTime, Option, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Component, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { ListClips } from "../client/clips.js";
import { ServerEvents } from "../client/events.js";
import { footageOffline } from "../client/footage-offline.js";
import type { FootageRequestFailedValue } from "../client/footage-offline.js";
import { ListTrips } from "../client/trips.js";
import { timecode } from "./stage-panel.js";

export const FootagePanelMessage = UiSchema.TaggedEnum({
  ClickedClip: { clipId: ClipId, durationUs: Schema.Int },
  ClickedTrips: {},
  PickedTrip: { trip: TripId },
  ReceivedJob: { job: Job },
});

export const FootagePanelEvents = UiSchema.TaggedEnum({
  Picked: { clipId: ClipId, durationUs: Schema.Int },
});

const MONTHS = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "DEC",
];

const pad = (value: number) => String(value).padStart(2, "0");

const shotAt = (clip: ClipSummaryValue) => {
  const parts = DateTime.toPartsUtc(clip.takenAt);

  return `${pad(parts.day)} ${MONTHS[parts.month - 1] ?? ""} ${pad(parts.hour)}:${pad(parts.minute)}`;
};

const badge = (clip: ClipSummaryValue, progress: number | undefined) => {
  if (progress !== undefined && progress < 1) {
    return `PREPARING ${Math.round(progress * 100)}%`;
  }

  if (progress === 1 || clip.preview === "ready") {
    return "READY";
  }

  return clip.preview === "preparing" ? "PREPARING" : "";
};

export const FootagePanelNoDeps = Html.component({
  events: FootagePanelEvents,
  message: FootagePanelMessage,
  model: Schema.Struct({
    progress: Schema.Record(Schema.String, Schema.Finite),
    trip: Schema.NullOr(TripId),
  }),
  name: "FootagePanel",
  props: Schema.Struct({ used: Schema.Array(ClipId) }),
  queries: {
    clips: {
      args: ({ model }) =>
        model.trip === null ? undefined : { trip: model.trip },
      query: ListClips,
    },
    trips: { args: () => ({}), query: ListTrips },
  },
}).make({
  init: () => ({ progress: {}, trip: null }),
  subscriptions: () => [
    Subscription.make("prepare-jobs", "all", () =>
      Stream.unwrap(ServerEvents.useSync((events) => events.stream)).pipe(
        Stream.filter(
          Schema.is(Schema.TaggedStruct("JobProgress", { job: Job }))
        ),
        Stream.filter((event) => event.job.kind === "prepare"),
        Stream.map((event) =>
          FootagePanelMessage.ReceivedJob({ job: event.job })
        )
      )
    ),
  ],
  update: {
    ClickedClip: ($, { clipId, durationUs }) =>
      $.emit(FootagePanelEvents.Picked({ clipId, durationUs })),
    ClickedTrips: ($) => $.evolve({ trip: null }),
    PickedTrip: ($, { trip }) => $.evolve({ trip }),
    ReceivedJob: ($, { job }) =>
      $.evolve({
        progress: {
          ...$.model.progress,
          [job.subject]: job.state === "done" ? 1 : job.progress,
        },
      }),
  },
  view: (h, model) => {
    const used = new Set<string>(h.props.used);

    const failure = (cause: Cause.Cause<FootageRequestFailedValue>) =>
      Option.match(footageOffline(cause), {
        onNone: () =>
          h.p
            .class("alert")
            .attr("role", "alert")
            .children(
              Option.match(Cause.findErrorOption(cause), {
                onNone: () => String(cause),
                onSome: (error) => error.message,
              })
            ),
        onSome: (offline) =>
          h.div
            .class("offline")
            .attr("role", "alert")
            .attr("aria-label", "Footage folder not available")
            .children(
              h.p
                .class("offline-title")
                .children("Footage folder not available"),
              h.p
                .class("hint")
                .children(
                  `${offline.folder} · retrying every 10 seconds. Prepared clips and saved projects keep working.`
                )
            ),
      });

    const trips = AsyncResult.match(h.queries.trips, {
      onFailure: ({ cause }) => failure(cause),
      onInitial: () => h.p.class("hint").children("Loading trips…"),
      onSuccess: ({ value }) =>
        h.ul
          .attr("aria-label", "Trips")
          .class("trips")
          .children(
            value.map((trip) =>
              h.li.key(trip.id).children(
                h.button
                  .attr("type", "button")
                  .class("trip")
                  .on(
                    "click",
                    FootagePanelMessage.PickedTrip({ trip: trip.id })
                  )
                  .children(
                    trip.id,
                    trip.indexed ? "" : h.span.class("hint").children(" · NEW")
                  )
              )
            )
          ),
    });

    const clips = AsyncResult.match(h.queries.clips, {
      onFailure: ({ cause }) => failure(cause),
      onInitial: () =>
        h.p
          .class("hint")
          .children("Reading the trip (the first time takes a few seconds)…"),
      onSuccess: ({ value }) =>
        h.ul
          .attr("aria-label", "Clips")
          .class("footage")
          .children(
            value.clips.map((clip) => {
              const label = badge(clip, model.progress[clip.id]);
              const thumbnail = clip.thumbnails[1] ?? clip.thumbnails[0];

              return h.li.key(clip.id).children(
                h.button
                  .attr("type", "button")
                  .attr(
                    "title",
                    `${clip.file} · ${clip.width}×${clip.height} · ${clip.camera}`
                  )
                  .attr("aria-label", `Add ${clip.file}`)
                  .class(
                    "clip",
                    clip.orientation === "portrait" && "portrait",
                    used.has(clip.id) && "sel"
                  )
                  .style({
                    backgroundImage:
                      thumbnail === undefined ? "" : `url("${thumbnail}")`,
                  })
                  .on(
                    "click",
                    FootagePanelMessage.ClickedClip({
                      clipId: clip.id,
                      durationUs: clip.durationUs,
                    })
                  )
                  .children(
                    h.span
                      .class("when")
                      .children(
                        `${shotAt(clip)} · ${timecode(clip.durationUs)}`
                      ),
                    label !== "" && h.span.class("badge").children(label)
                  )
              );
            })
          ),
    });

    return h.section
      .attr("aria-label", "Footage")
      .children(
        h.h2
          .class("hdr")
          .children(
            "FOOTAGE",
            model.trip !== null &&
              h.button
                .attr("type", "button")
                .class("link")
                .on("click", FootagePanelMessage.ClickedTrips())
                .children(`◀ ${model.trip}`)
          ),
        model.trip === null ? trips : clips
      );
  },
});

export const FootagePanel = FootagePanelNoDeps.pipe(
  Component.provide(ListTrips.layer),
  Component.provide(ListClips.layer)
);
