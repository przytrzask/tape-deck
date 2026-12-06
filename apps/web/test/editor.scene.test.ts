import { describe, it } from "@effect/vitest";
import {
  AssetId,
  ClipId,
  ProjectId,
  Revision,
  VersionId,
  addClip,
  applyPreset,
  createProject,
  planProject,
  setInstanceOverlay,
  toggleEffect,
} from "@tape-deck/domain";
import type {
  OverlaySummaryValue,
  ProjectSnapshotValue,
  ProjectValue,
} from "@tape-deck/domain";
import { Effect, Option, Result } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { Edits } from "../src/client/edit.js";
import { LoadProject } from "../src/client/load-project.js";
import { SendEdit } from "../src/client/send-edit.js";
import { ChosenInView } from "../src/features/rack/chosen-in-view.js";
import { EngineStage } from "../src/features/stage/engine-stage.js";
import { TrackWidth } from "../src/features/timeline/track-width.js";
import { EditorNoDeps, sendCommand } from "../src/views/editor.js";
import {
  VersionsPanel,
  VersionsPanelEvents,
} from "../src/views/versions-panel.js";

const projectId = ProjectId.make("laax-test");

const clipId = ClipId.make("LAAX/DJI_20260114203205_0002_D.MP4");

const withClip = Result.getOrThrow(
  addClip(createProject({ id: projectId, name: "LAAX test" }), {
    clipId,
    durationUs: 11_411_400,
  })
);

const snapshotOf = (project: ProjectValue): ProjectSnapshotValue => ({
  history: { redo: 0, undo: 0 },
  media: [
    {
      clipId,
      preview: "ready",
      previewUrl: "/media/clips/LAAX/DJI_20260114203205_0002_D.MP4/preview.mp4",
    },
  ],
  overlays: [],
  project,
});

const stageOf = (project: ProjectValue) =>
  EngineStage({
    gains: project.clips.map((clip) => ({
      clipId: clip.id,
      gain: project.clipSound,
    })),
    music: null,
    overlays: [],
    plan: planProject(project, snapshotOf(project).media),
    playing: false,
    quality: "NORMAL",
    seek: { atUs: 0, serial: 0 },
    sources: [
      {
        key: clipId,
        url: "/media/clips/LAAX/DJI_20260114203205_0002_D.MP4/preview.mp4",
      },
    ],
  });

const rack = HtmlLocator.role("navigation", { name: "Tape effects" });

const row = (name: string) =>
  Locator.inside(rack, HtmlLocator.role("button", { name }));

const chips = Locator.inside(
  HtmlLocator.role("list", { name: "Chain" }),
  HtmlLocator.role("listitem")
);

const openedWith = (overlays: readonly OverlaySummaryValue[]) =>
  Effect.gen(function* openEditor() {
    const s = yield* HtmlScene.make(EditorNoDeps, { projectId });

    return s
      .loaded("music", [])
      .loaded("overlays", overlays)
      .resolve(LoadProject, snapshotOf(withClip))
      .expectMount(stageOf(withClip))
      .mounted(TrackWidth, 1000);
  });

const opened = openedWith([]);

const PERFORATION = AssetId.make(
  "EZCO-DirtyLetterboxes2-HD/Film Perforations/16mm_Perf50D_Alpha_Normal.mov"
);

const STROKE = AssetId.make(
  "EZCO-MixedMedia/Templates/AE Templates/S7 (AE)/stroke_anim.mp4"
);

const OVERLAY_LIST: readonly OverlaySummaryValue[] = [
  {
    blend: "HARD LIGHT",
    folder: "EZCO-8mmGrain/16x9",
    id: AssetId.make("EZCO-8mmGrain/16x9/8mmGrain_16x9_HardLight.mp4"),
    greenScreen: false,
    name: "8mmGrain_16x9_HardLight.mp4",
    preview: "none",
    thumbnailUrl:
      "/media/overlays/EZCO-8mmGrain/16x9/8mmGrain_16x9_HardLight.mp4/thumb.jpg",
    transparent: false,
  },
  {
    blend: "NORMAL",
    folder: "EZCO-DirtyLetterboxes2-HD/Film Perforations",
    greenScreen: false,
    id: PERFORATION,
    name: "16mm_Perf50D_Alpha_Normal.mov",
    preview: "none",
    transparent: true,
  },
  {
    blend: "SCREEN",
    folder: "Film Burns",
    greenScreen: false,
    id: AssetId.make("Film Burns/Burn05.mov"),
    name: "Burn05.mov",
    preview: "ready",
    previewUrl: "/media/overlays/Film%20Burns/Burn05.mov/overlay.mp4",
    transparent: false,
  },
  {
    blend: "NORMAL",
    folder: "EZCO-MixedMedia/Templates/AE Templates/S7 (AE)",
    greenScreen: true,
    id: STROKE,
    name: "stroke_anim.mp4",
    preview: "none",
    transparent: false,
  },
];

const overlayList = HtmlLocator.role("list", { name: "Overlay videos" });

const parameters = HtmlLocator.role("region", { name: "Parameters" });

const chipButton = HtmlLocator.role("button", { name: /^011 OVERLAY LAYER/u });

const pressed = Locator.attr("aria-pressed", "true");

const pressedChip = Locator.inside(chips, Locator.and(chipButton, pressed));

const chosenButton = Locator.inside(
  overlayList,
  Locator.and(HtmlLocator.role("button"), pressed)
);

const overlayButtons = Locator.inside(overlayList, HtmlLocator.role("button"));

const perforationButton = Locator.inside(
  overlayList,
  HtmlLocator.role("button", { name: /16mm_Perf50D_Alpha_Normal/u })
);

describe("Editor", () => {
  it.effect(
    "the overlay SOURCE list searches the videos, and picking one sets it with its suggested blend mode",
    () =>
      Effect.gen(function* picksOverlay() {
        const layered = toggleEffect(withClip, { effectId: "overlay" });

        const s = yield* HtmlScene.make(EditorNoDeps, { projectId });

        const picked = {
          ...layered,
          look: setInstanceOverlay(layered.look, 1, Option.some(PERFORATION), {
            blend: "NORMAL",
          }),
        };

        s.loaded("music", [])
          .loaded("overlays", OVERLAY_LIST)
          .resolve(LoadProject, snapshotOf(layered))
          .expectMount(stageOf(layered))
          .mounted(TrackWidth, 1000)
          .click(
            Locator.inside(
              chips,
              HtmlLocator.role("button", {
                name: /^011 OVERLAY LAYER · NO VIDEO/u,
              })
            )
          )
          .expectMount(ChosenInView({ chosen: "" }))
          .expect(overlayButtons)
          .toHaveCount(5)
          .type(HtmlLocator.label("SOURCE"), "perf alpha")
          .expect(overlayButtons)
          .toHaveCount(1)
          .click(perforationButton)
          .resolve(
            sendCommand(projectId, Edits.SetLook.make({ look: picked.look })),
            snapshotOf({ ...picked, revision: Revision.make(3) })
          )
          .expect(perforationButton)
          .toHaveAttribute("aria-pressed", "true")
          .expect(HtmlLocator.role("combobox", { name: "BLEND" }))
          .toHaveValue("6");
      })
  );

  it.effect(
    "picking a green-screen video (tagged KEY) turns KEY GREEN on at NORMAL and shows the key tuning; switching it off hides the tuning",
    () =>
      Effect.gen(function* picksGreenScreen() {
        const layered = toggleEffect(withClip, {
          effectId: "overlay",
          overlay: AssetId.make("Film Burns/Burn05.mov"),
        });

        const s = yield* HtmlScene.make(EditorNoDeps, { projectId });
        const stroke = OVERLAY_LIST.find((overlay) => overlay.id === STROKE);

        const picked = {
          ...layered,
          look: setInstanceOverlay(
            layered.look,
            1,
            Option.some(STROKE),
            stroke
          ),
        };

        const keySwitch = Locator.inside(
          parameters,
          HtmlLocator.role("button", { name: "KEY GREEN" })
        );

        const threshold = HtmlLocator.role("slider", {
          name: /^KEY THRESHOLD/u,
        });

        const strokeButton = Locator.inside(
          overlayList,
          HtmlLocator.role("button", { name: /stroke_anim/u })
        );

        s.loaded("music", [])
          .loaded("overlays", OVERLAY_LIST)
          .resolve(LoadProject, snapshotOf(layered))
          .expectMount(stageOf(layered))
          .mounted(TrackWidth, 1000)
          .click(
            Locator.inside(
              chips,
              HtmlLocator.role("button", { name: /^011 OVERLAY LAYER/u })
            )
          )
          .expectMount(ChosenInView({ chosen: "Film Burns/Burn05.mov" }))
          .expect(keySwitch)
          .toHaveAttribute("aria-pressed", "false")
          .expect(threshold)
          .toHaveCount(0)
          .type(HtmlLocator.label("SOURCE"), "key")
          .expect(overlayButtons)
          .toHaveCount(1)
          .expect(strokeButton)
          .toHaveText(/NORMAL · KEY/u)
          .click(strokeButton)
          .resolve(
            sendCommand(projectId, Edits.SetLook.make({ look: picked.look })),
            snapshotOf({ ...picked, revision: Revision.make(3) })
          )
          .expect(keySwitch)
          .toHaveAttribute("aria-pressed", "true")
          .expect(keySwitch)
          .toHaveText("ON")
          .expect(threshold)
          .toHaveCount(1)
          .expect(HtmlLocator.role("combobox", { name: "BLEND" }))
          .toHaveValue("6")
          .click(keySwitch)
          .resolve(
            sendCommand(
              projectId,
              Edits.SetEffectParam.make({ key: "key", uid: 1, value: 0 })
            ),
            snapshotOf({
              ...picked,
              look: {
                effects: picked.look.effects.map((effect) => ({
                  ...effect,
                  params: { ...effect.params, key: 0 },
                })),
              },
              revision: Revision.make(4),
            })
          )
          .expect(keySwitch)
          .toHaveAttribute("aria-pressed", "false")
          .expect(threshold)
          .toHaveCount(0);
      })
  );

  it.effect(
    "clicking 001 VHS TAPE twice leaves no chip, and the row highlight follows the look",
    () =>
      Effect.gen(function* togglesVhsTape() {
        const s = yield* opened;
        const once = toggleEffect(withClip, { effectId: "vhs-tape" });

        s.expect(chips)
          .toHaveCount(0)
          .click(row("001 VHS TAPE"))
          .expect(chips)
          .toHaveCount(1)
          .expect(row("001 VHS TAPE"))
          .toHaveAttribute("aria-pressed", "true")
          .expectMount(stageOf(once))
          .click(row("001 VHS TAPE"))
          .expect(chips)
          .toHaveCount(0)
          .expect(row("001 VHS TAPE"))
          .toHaveAttribute("aria-pressed", "false")
          .expectMount(stageOf(withClip))
          .resolve(
            SendEdit,
            snapshotOf({ ...once, revision: Revision.make(2) })
          )
          .resolve(
            SendEdit,
            snapshotOf({ ...withClip, revision: Revision.make(3) })
          )
          .expect(chips)
          .toHaveCount(0);
      })
  );

  it.effect("OVERLAY LAYER stacks a new layer on every click", () =>
    Effect.gen(function* stacksOverlays() {
      const s = yield* opened;

      const one = toggleEffect(withClip, { effectId: "overlay" });
      const two = toggleEffect(one, { effectId: "overlay" });

      s.click(row("011 OVERLAY LAYER"))
        .expectMount(ChosenInView({ chosen: "" }))
        .click(row("011 OVERLAY LAYER"))
        .expect(chips)
        .toHaveCount(2)
        .expect(pressedChip)
        .toHaveCount(1)
        .expect(Locator.attr("id", "overlay-2"))
        .toHaveCount(1)
        .expect(row("011 OVERLAY LAYER"))
        .toHaveAttribute("aria-pressed", "true")
        .expectMount(stageOf(two))
        .resolve(SendEdit, snapshotOf({ ...one, revision: Revision.make(2) }))
        .resolve(SendEdit, snapshotOf({ ...two, revision: Revision.make(3) }))
        .expect(chips)
        .toHaveCount(2);
    })
  );

  it.effect(
    "clicking 011 OVERLAY LAYER selects the new layer, so PARAMETERS shows its SOURCE picker",
    () =>
      Effect.gen(function* selectsNewOverlay() {
        const s = yield* openedWith(OVERLAY_LIST);
        const [first] = OVERLAY_LIST;
        const firstId = first?.id ?? PERFORATION;

        const layered = toggleEffect(withClip, {
          effectId: "overlay",
          overlay: firstId,
        });

        s.expect(parameters)
          .toHaveText(/CLICK A CHIP TO CHANGE ITS SETTINGS OR OVERLAY VIDEO/u)
          .click(row("011 OVERLAY LAYER"))
          .expectMount(ChosenInView({ chosen: firstId }))
          .expect(pressedChip)
          .toHaveCount(1)
          .expect(HtmlLocator.label("SOURCE"))
          .toHaveCount(1)
          .expect(chosenButton)
          .toHaveAttribute("title", firstId)
          .resolve(
            SendEdit,
            snapshotOf({ ...layered, revision: Revision.make(2) })
          )
          .expect(pressedChip)
          .toHaveCount(1);
      })
  );

  it.effect(
    "applying WORN RENTAL TAPE selects its overlay layer and shows the video it uses",
    () =>
      Effect.gen(function* selectsPresetOverlay() {
        const s = yield* openedWith(OVERLAY_LIST);
        const worn = applyPreset(withClip, { preset: "WORN RENTAL TAPE" });

        const overlay = worn.look.effects.find(
          (instance) => instance.effectId === "overlay"
        );

        const chosen = Option.getOrElse(
          overlay?.overlay ?? Option.none(),
          () => ""
        );

        s.click(
          Locator.inside(
            HtmlLocator.role("navigation", { name: "Looks" }),
            HtmlLocator.role("button", { name: "WORN RENTAL TAPE" })
          )
        )
          .expectMount(ChosenInView({ chosen }))
          .expect(
            Locator.inside(
              chips,
              Locator.and(
                HtmlLocator.role("button", {
                  name: /^011 OVERLAY LAYER · EZCO-VHS-Play08\.mp4/u,
                }),
                pressed
              )
            )
          )
          .toHaveCount(1)
          .expect(HtmlLocator.role("heading", { name: "011 OVERLAY LAYER" }))
          .toHaveCount(1)
          .expect(HtmlLocator.label("SOURCE"))
          .toHaveCount(1)
          .resolve(
            SendEdit,
            snapshotOf({ ...worn, revision: Revision.make(2) })
          )
          .expect(HtmlLocator.label("SOURCE"))
          .toHaveCount(1);
      })
  );

  it.effect("keeps the server's later edit when its own edit is saved", () =>
    Effect.gen(function* adoptsServer() {
      const s = yield* opened;
      const agent = toggleEffect(withClip, { effectId: "crt" });
      const both = toggleEffect(agent, { effectId: "dither" });

      s.click(row("007 ORDERED DITHER"))
        .resolve(SendEdit, snapshotOf({ ...both, revision: Revision.make(2) }))
        .expect(chips)
        .toHaveCount(2)
        .expect(row("008 CRT MONITOR"))
        .toHaveAttribute("aria-pressed", "true");
    })
  );

  it.effect(
    "RESTORE in the versions panel asks the host to restore and adopts its answer",
    () =>
      Effect.gen(function* restoresVersion() {
        const s = yield* opened;
        const versionId = VersionId.make("0001-agent-first-cut");
        const restored = toggleEffect(withClip, { effectId: "crt" });

        s.childEmit(VersionsPanel, VersionsPanelEvents.Restore({ versionId }))
          .resolve(
            sendCommand(projectId, Edits.RestoreVersion.make({ versionId })),
            snapshotOf({ ...restored, revision: Revision.make(2) })
          )
          .expect(chips)
          .toHaveCount(1)
          .expectMount(stageOf({ ...restored, revision: Revision.make(2) }));
      })
  );
});
