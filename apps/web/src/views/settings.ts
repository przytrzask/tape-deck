import {
  Aspect,
  Fps,
  Framing,
  Resolution,
  Transition,
} from "@tape-deck/domain";
import type { ProjectValue } from "@tape-deck/domain";
import { Option, Schema } from "effect";
import type { Html } from "effect/ui/html";

import { Edits } from "../client/edit.js";
import type { EditValue } from "../client/edit.js";
import { EditorMessage } from "./editor-state.js";
import type { EditorMessageValue } from "./editor-state.js";
import { timecode } from "./stage-panel.js";
import { clipStarts } from "./timeline-model.js";
import { clipName } from "./timeline.js";

type H = Html.H<EditorMessageValue>;

const edit = (value: EditValue) => EditorMessage.RequestedEdit({ edit: value });

const choose = <A>(
  h: H,
  setting: {
    readonly id: string;
    readonly label: string;
    readonly options: readonly (readonly [A, string])[];
    readonly pick: (value: string) => EditValue | undefined;
    readonly value: A;
  }
) =>
  h.div.class("param").children(
    h.label
      .attr("for", setting.id)
      .class("lab")
      .children(h.span(setting.label)),
    h.select
      .attr("id", setting.id)
      .value(String(setting.value))
      .on("change", ({ value }) => {
        const picked = setting.pick(value);

        return picked === undefined ? undefined : edit(picked);
      })
      .children(
        setting.options.map(([value, label]) =>
          h.option
            .key(String(value))
            .attr("value", String(value))
            .children(label)
        )
      )
  );

const pickWith =
  <A>(
    schema: Schema.Codec<A, string | number>,
    make: (value: A) => EditValue,
    parse: (value: string) => string | number = (value) => value
  ) =>
  (value: string) =>
    Option.getOrUndefined(
      Option.map(Schema.decodeOption(schema)(parse(value)), make)
    );

const SOUND_LEVELS = [
  ["film", "FILM LEVEL"],
  ["0", "MUTE"],
  ["0.5", "50 %"],
  ["1", "100 %"],
  ["1.5", "150 %"],
] as const;

const percentOf = (gain: number) => `${Math.round(gain * 100)} %`;

export const settingsPanel = (
  h: H,
  project: ProjectValue,
  selectedClip: string | null
) => {
  const { settings } = project;
  const clip = project.clips.find((each) => each.id === selectedClip);

  return h.section.attr("aria-label", "Film settings").children(
    h.h2
      .class("hdr")
      .children(
        h.span("FILM"),
        h.span(timecode(clipStarts(project).durationUs))
      ),
    choose(h, {
      id: "setting-aspect",
      label: "ASPECT",
      options: [
        ["16:9", "16:9 WIDE"],
        ["4:3", "4:3 TV"],
        ["9:16", "9:16 STORIES"],
      ],
      pick: pickWith(Aspect, (aspect) => Edits.SetSettings.make({ aspect })),
      value: settings.aspect,
    }),
    choose(h, {
      id: "setting-framing",
      label: "FRAMING",
      options: [
        ["fill", "FILL (CROP)"],
        ["fit", "FIT (BARS)"],
      ],
      pick: pickWith(Framing, (framing) => Edits.SetSettings.make({ framing })),
      value: settings.framing,
    }),
    choose(h, {
      id: "setting-resolution",
      label: "EXPORT",
      options: [
        ["1080p", "1080P"],
        ["4K", "4K"],
      ],
      pick: pickWith(Resolution, (resolution) =>
        Edits.SetSettings.make({ resolution })
      ),
      value: settings.resolution,
    }),
    choose(h, {
      id: "setting-fps",
      label: "FRAME RATE",
      options: [
        [25, "25 FPS"],
        [30, "30 FPS"],
        [60, "60 FPS"],
      ],
      pick: pickWith(Fps, (fps) => Edits.SetSettings.make({ fps }), Number),
      value: settings.fps,
    }),
    choose(h, {
      id: "setting-transition",
      label: "CUTS",
      options: [
        ["CUT", "CUT"],
        ["FADE", "FADE TO BLACK"],
        ["TRACKING_GLITCH", "TRACKING GLITCH"],
        ["STATIC", "STATIC"],
      ],
      pick: pickWith(Transition, (transition) =>
        Edits.SetTransition.make({ timelineClipId: null, transition })
      ),
      value: project.defaultTransition,
    }),
    h.div.class("param").children(
      h.label
        .attr("for", "setting-clip-sound")
        .class("lab")
        .children(
          h.span("CLIP SOUND"),
          h.span.class("v").children(percentOf(project.clipSound))
        ),
      h.input
        .attr("id", "setting-clip-sound")
        .attrs({ max: "2", min: "0", step: "0.05", type: "range" })
        .value(String(project.clipSound))
        .on("change", ({ value }) =>
          edit(
            Edits.SetSound.make({ gain: Number(value), timelineClipId: null })
          )
        )
    ),
    clip !== undefined &&
      choose(h, {
        id: "setting-own-sound",
        label: `SOUND OF ${clipName(clip)}`,
        options: SOUND_LEVELS,
        pick: (value) =>
          Edits.SetSound.make({
            gain: value === "film" ? null : Number(value),
            timelineClipId: clip.id,
          }),
        value: Option.match(clip.sound, {
          onNone: () => "film",
          onSome: String,
        }),
      })
  );
};
