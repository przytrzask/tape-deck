import { describe, it } from "@effect/vitest";
import {
  ClipId,
  ProjectId,
  Revision,
  VersionId,
  addClip,
  createProject,
  planProject,
  toggleEffect,
} from "@tape-deck/domain";
import type { ProjectSnapshotValue, ProjectValue } from "@tape-deck/domain";
import { Effect, Result } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { Edits } from "../src/client/edit.js";
import { LoadProject } from "../src/client/load-project.js";
import { SendEdit } from "../src/client/send-edit.js";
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

const opened = Effect.gen(function* openEditor() {
  const s = yield* HtmlScene.make(EditorNoDeps, { projectId });

  return s
    .loaded("music", [])
    .loaded("overlays", [])
    .resolve(LoadProject, snapshotOf(withClip))
    .expectMount(stageOf(withClip))
    .mounted(TrackWidth, 1000);
});

describe("Editor", () => {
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
        .click(row("011 OVERLAY LAYER"))
        .expect(chips)
        .toHaveCount(2)
        .expect(row("011 OVERLAY LAYER"))
        .toHaveAttribute("aria-pressed", "true")
        .expectMount(stageOf(two))
        .resolve(SendEdit, snapshotOf({ ...one, revision: Revision.make(2) }))
        .resolve(SendEdit, snapshotOf({ ...two, revision: Revision.make(3) }))
        .expect(chips)
        .toHaveCount(2);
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
