import { describe, expect, it } from "@effect/vitest";
import {
  ClipId,
  Micros,
  ProjectId,
  TimelineClipId,
  addClip,
  createProject,
} from "@tape-deck/domain";
import type { ProjectSnapshotValue, ProjectValue } from "@tape-deck/domain";
import { Effect, Result } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { Edits } from "../src/client/edit.js";
import type { EditValue } from "../src/client/edit.js";
import { LoadProject } from "../src/client/load-project.js";
import { SendEdit } from "../src/client/send-edit.js";
import {
  EngineStage,
  StageEvents,
} from "../src/features/stage/engine-stage.js";
import { TrackWidth } from "../src/features/timeline/track-width.js";
import { EditorNoDeps, sendCommand } from "../src/views/editor.js";

const projectId = ProjectId.make("laax-test");

const FILE = "DJI_20260114203205_0002_D.MP4";

const clipId = ClipId.make(`LAAX/${FILE}`);

const LENGTH_US = 10_000_000;

const TRACK_PX = 1000;

const addOne = (project: ProjectValue) =>
  Result.getOrThrow(addClip(project, { clipId, durationUs: LENGTH_US }));

const twoClips = addOne(
  addOne(createProject({ id: projectId, name: "LAAX test" }))
);

const snapshotOf = (project: ProjectValue): ProjectSnapshotValue => ({
  history: { redo: 0, undo: 0 },
  media: [
    {
      clipId,
      durationUs: Micros.make(LENGTH_US),
      fps: 30,
      preview: "ready",
      previewUrl: `/media/clips/LAAX/${FILE}/preview.mp4`,
    },
  ],
  overlays: [],
  project,
});

const pointer = (x: number) => ({
  alt: false,
  button: 0,
  ctrl: false,
  meta: false,
  pointerId: 1,
  pointerType: "mouse",
  shift: false,
  x,
  y: 10,
});

const lane = HtmlLocator.role("list", { name: "Video lane" });

const inLane = (locator: Locator.Locator) => Locator.inside(lane, locator);

const endOf = (position: number) =>
  inLane(
    HtmlLocator.role("slider", { name: `Trim the end of clip ${position}` })
  );

const clipButton = (position: number) =>
  inLane(
    HtmlLocator.role("button", { name: new RegExp(`^Clip ${position}:`, "u") })
  );

const allClips = inLane(HtmlLocator.role("button", { name: /^Clip /u }));

const timeOf = (position: number) =>
  Locator.inside(clipButton(position), Locator.className("time"));

const SOURCE = { durationUs: LENGTH_US, fps: 30 };

const sent = (edit: EditValue) => sendCommand(projectId, edit);

const opened = Effect.gen(function* openEditor() {
  const s = yield* HtmlScene.make(EditorNoDeps, { projectId });

  return s
    .loaded("music", [])
    .loaded("overlays", [])
    .resolve(LoadProject, snapshotOf(twoClips))
    .mounted(EngineStage, StageEvents.Started.make({ renderer: "webgl2" }))
    .mounted(TrackWidth, TRACK_PX);
});

const saved = snapshotOf(twoClips);

describe("Timeline", () => {
  it.effect(
    "dragging a trim handle edits locally and sends one trimClip on release",
    () =>
      Effect.gen(function* trimsOnRelease() {
        const s = yield* opened;

        s.fire(endOf(1), "pointerdown", pointer(500))
          .fire(endOf(1), "pointermove", pointer(450))
          .fire(endOf(1), "pointermove", pointer(400))
          .expect(endOf(1))
          .toHaveAttribute("aria-valuenow", String(8_000_000))
          .expect(HtmlLocator.role("status", { name: "Trim" }))
          .toHaveText("IN 0:00.0OUT 0:08.0LEN 0:08.0");

        expect(s.pending).toHaveLength(0);

        s.fire(endOf(1), "pointerup", pointer(400))
          .expect(HtmlLocator.role("status", { name: "Trim" }))
          .toBeAbsent()
          .resolve(
            sent(
              Edits.TrimClip.make({
                ...SOURCE,
                inUs: 0,
                outUs: LENGTH_US - (100 * 2 * LENGTH_US) / TRACK_PX,
                timelineClipId: TimelineClipId.make("clip-1"),
              })
            ),
            saved
          );
      })
  );

  it.effect("dragging a clip past the next one sends one moveClip", () =>
    Effect.gen(function* movesOnRelease() {
      const s = yield* opened;

      s.fire(clipButton(1), "pointerdown", pointer(250))
        .fire(clipButton(1), "pointermove", pointer(500))
        .fire(clipButton(1), "pointermove", pointer(800))
        .fire(clipButton(1), "pointerup", pointer(800))
        .resolve(
          sent(
            Edits.MoveClip.make({
              timelineClipId: TimelineClipId.make("clip-1"),
              toIndex: 1,
            })
          ),
          saved
        );
    })
  );

  it.effect(
    "S splits the clip under the playhead and OWN LOOK scopes the rack to the second half",
    () =>
      Effect.gen(function* splitsAndOwnsLook() {
        const s = yield* opened;

        s.type(HtmlLocator.role("slider", { name: "Playhead" }), "12500000")
          .fireDocument("keydown", { key: "s" })
          .expect(allClips)
          .toHaveCount(3)
          .expect(clipButton(3))
          .toHaveAttribute("aria-pressed", "true")
          .click(
            Locator.inside(
              HtmlLocator.role("status", { name: "Look scope" }),
              HtmlLocator.role("button", { name: "OWN LOOK" })
            )
          )
          .expect(HtmlLocator.role("status", { name: "Look scope" }))
          .toHaveText(/OWN LOOK/u)
          .expect(clipButton(3))
          .toHaveAccessibleName(/OWN LOOK/u)
          .resolve(
            sent(
              Edits.SplitClip.make({
                ...SOURCE,
                atUs: 2_500_000,
                timelineClipId: TimelineClipId.make("clip-2"),
              })
            ),
            saved
          )
          .resolve(SendEdit, saved);
      })
  );

  it.effect(
    "[ and ] trim the clip under the playhead to it with one trimClip each, and [ keeps the frame under the playhead",
    () =>
      Effect.gen(function* trimsAtPlayhead() {
        const s = yield* opened;
        const playhead = HtmlLocator.role("slider", { name: "Playhead" });

        s.type(playhead, "13000000")
          .fireDocument("keydown", { key: "]" })
          .expect(timeOf(2))
          .toHaveText("0:00.0–0:03.0")
          .type(playhead, "4000000")
          .fireDocument("keydown", { key: "[" })
          .expect(timeOf(1))
          .toHaveText("0:04.0–0:10.0")
          .expect(Locator.text("00:00 / 00:09"))
          .toExist()
          .resolve(
            sent(
              Edits.TrimClip.make({
                ...SOURCE,
                inUs: 0,
                outUs: 3_000_000,
                timelineClipId: TimelineClipId.make("clip-2"),
              })
            ),
            saved
          )
          .resolve(
            sent(
              Edits.TrimClip.make({
                ...SOURCE,
                inUs: 4_000_000,
                outUs: LENGTH_US,
                timelineClipId: TimelineClipId.make("clip-1"),
              })
            ),
            saved
          );
      })
  );

  it.effect("] on a clip's first frame sends nothing and says why", () =>
    Effect.gen(function* trimsNothing() {
      const s = yield* opened;

      s.type(HtmlLocator.role("slider", { name: "Playhead" }), "10000000")
        .fireDocument("keydown", { key: "]" })
        .expect(
          Locator.and(HtmlLocator.role("status"), Locator.text("FIRST FRAME"))
        )
        .toExist();

      expect(s.pending).toHaveLength(0);
    })
  );

  it.effect("Cmd+Z asks the host to undo and Shift+Cmd+Z to redo", () =>
    Effect.gen(function* undoesFromKeyboard() {
      const s = yield* opened;

      s.fireDocument("keydown", { key: "z", meta: true })
        .fireDocument("keydown", { key: "z", meta: true, shift: true })
        .resolve(sent(Edits.Undo.make({})), saved)
        .resolve(sent(Edits.Redo.make({})), saved);
    })
  );
});
