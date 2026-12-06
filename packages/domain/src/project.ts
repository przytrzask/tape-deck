import { Schema } from "effect";

import { OverlayPreview } from "./assets.js";
import { ClipId, PreviewState, TripId, clipIdOf } from "./footage.js";
import { AssetId, Micros, ProjectId, Revision } from "./ids.js";
import { Look } from "./look.js";
import { Aspect, Framing } from "./plan.js";

export const Resolution = Schema.Literals(["1080p", "4K"]).annotate({
  description: "The export resolution",
});

export const Fps = Schema.Literals([25, 30, 60]).annotate({
  description: "The film's frame rate",
});

export const Transition = Schema.Literals([
  "CUT",
  "FADE",
  "TRACKING_GLITCH",
  "STATIC",
]).annotate({
  description:
    "How one clip changes to the next: `CUT`, `FADE` (to black), `TRACKING_GLITCH` or `STATIC`",
});

export const Gain = Schema.Finite.check(
  Schema.isBetween({ maximum: 2, minimum: 0 })
).annotate({ description: "A sound level: 0 is silent, 1 is as recorded" });

export const Settings = Schema.Struct({
  aspect: Aspect,
  fps: Fps,
  framing: Framing,
  resolution: Resolution,
});

export type SettingsValue = typeof Settings.Type;

export const DEFAULT_SETTINGS: SettingsValue = {
  aspect: "16:9",
  fps: 30,
  framing: "fill",
  resolution: "1080p",
};

export const TimelineClipId = Schema.String.check(
  Schema.isPattern(/^clip-[1-9]\d*$/u)
)
  .pipe(Schema.brand("TimelineClipId"))
  .annotate({
    description:
      "One clip on the project's timeline, for example `clip-3`. The same footage clip can be on the timeline more than once, each time with its own id",
  });

export type TimelineClipIdValue = typeof TimelineClipId.Type;

export const ClipRef = Schema.Struct({
  file: Schema.String,
  trip: TripId,
}).annotate({ description: "The footage clip a timeline clip plays" });

export type ClipRefValue = typeof ClipRef.Type;

export const clipRefId = (ref: ClipRefValue) => clipIdOf(ref.trip, ref.file);

export const TimelineClip = Schema.Struct({
  id: TimelineClipId,
  inUs: Micros,
  look: Schema.Option(Look).annotate({
    description:
      "The clip's own look (OWN LOOK), or none to use the film's look",
  }),
  outUs: Micros,
  sound: Schema.Option(Gain).annotate({
    description:
      "The clip's own sound level, or none to use the film's `clipSound`",
  }),
  source: ClipRef,
  transitionToNext: Schema.Option(Transition),
}).annotate({
  description:
    "One clip on the timeline. It plays `source` from `inUs` to `outUs` (microseconds into the footage clip)",
});

export type TimelineClipValue = typeof TimelineClip.Type;

export const Music = Schema.Struct({ assetId: AssetId, gain: Gain });

export const Project = Schema.Struct({
  clipSound: Gain,
  clips: Schema.Array(TimelineClip),
  defaultTransition: Transition,
  id: ProjectId,
  look: Look,
  music: Schema.Option(Music),
  name: Schema.String,
  revision: Revision,
  schemaVersion: Schema.Literal(1),
  settings: Settings,
}).annotate({
  description:
    "A film: clips in order on one video lane, the film's look, settings and sound. `revision` goes up by one with every saved edit",
});

export type ProjectValue = typeof Project.Type;

export const ClipMediaState = Schema.Struct({
  clipId: ClipId,
  durationUs: Schema.optionalKey(
    Micros.annotate({
      description: "The footage clip's full length, from the trip index",
    })
  ),
  fps: Schema.optionalKey(
    Schema.Finite.annotate({
      description:
        "The footage clip's frame rate; trims and splits snap to its frames",
    })
  ),
  preview: PreviewState,
  previewUrl: Schema.optionalKey(Schema.String),
  takenAt: Schema.optionalKey(
    Schema.DateTimeUtc.annotate({
      description:
        "When the clip started (wall clock after the trip's clock fix), from the trip index",
    })
  ),
  thumbnails: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({
      description: "URLs of the clip's thumbnails that exist so far",
    })
  ),
}).annotate({
  description:
    "What the host knows about one footage clip used by the project: its preview copy and shooting time",
});

export type ClipMediaStateValue = typeof ClipMediaState.Type;

export const EditHistory = Schema.Struct({
  redo: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  undo: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
}).annotate({
  description:
    "How many edits `undo` and `redo` can step through. The history lives in the host's memory, so a restart clears it",
});

export type EditHistoryValue = typeof EditHistory.Type;

export const ProjectSnapshot = Schema.Struct({
  history: EditHistory,
  media: Schema.Array(ClipMediaState),
  overlays: Schema.Array(OverlayPreview).annotate({
    description:
      "The preview state of every overlay video the project's looks use",
  }),
  project: Project,
}).annotate({
  description:
    "A project as saved, with the preview state of every footage clip and overlay video it uses",
});

export type ProjectSnapshotValue = typeof ProjectSnapshot.Type;
