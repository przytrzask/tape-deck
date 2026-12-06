import { describe, it } from "@effect/vitest";
import {
  ClipId,
  DEFAULT_TITLE_LOOK,
  Micros,
  ProjectId,
  TitleId,
  addClip,
  addTitle,
  createProject,
} from "@tape-deck/domain";
import type { ProjectSnapshotValue, ProjectValue } from "@tape-deck/domain";
import { Effect, Result } from "effect";
import { HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { Edits } from "../src/client/edit.js";
import type { EditValue } from "../src/client/edit.js";
import { LoadProject } from "../src/client/load-project.js";
import {
  EngineStage,
  StageEvents,
} from "../src/features/stage/engine-stage.js";
import { TrackWidth } from "../src/features/timeline/track-width.js";
import { EditorNoDeps, sendCommand } from "../src/views/editor.js";

const projectId = ProjectId.make("laax-titles");

const FILE = "DJI_20260114203205_0002_D.MP4";

const clipId = ClipId.make(`LAAX/${FILE}`);

const LENGTH_US = 10_000_000;

const TRACK_PX = 1000;

const addOne = (project: ProjectValue) =>
  Result.getOrThrow(addClip(project, { clipId, durationUs: LENGTH_US }));

const twoClips = addOne(
  addOne(createProject({ id: projectId, name: "LAAX titles" }))
);

const titled = Result.getOrThrow(
  addTitle(twoClips, { endUs: 3_000_000, startUs: 0, text: "LAAX 2026" })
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

const lane = HtmlLocator.role("list", { name: "Titles lane" });

const block = (position: number) =>
  Locator.inside(
    lane,
    HtmlLocator.role("button", { name: new RegExp(`^Title ${position}:`, "u") })
  );

const panel = HtmlLocator.role("region", { name: "Title" });

const textField = HtmlLocator.role("textbox", { name: "Title text" });

const sent = (edit: EditValue) => sendCommand(projectId, edit);

const opened = (project: ProjectValue) =>
  Effect.gen(function* openEditor() {
    const s = yield* HtmlScene.make(EditorNoDeps, { projectId });

    return s
      .loaded("music", [])
      .loaded("overlays", [])
      .resolve(LoadProject, snapshotOf(project))
      .mounted(EngineStage, StageEvents.Started.make({ renderer: "webgl2" }))
      .mounted(TrackWidth, TRACK_PX);
  });

const FIRST = TitleId.make("title-1");

describe("Titles", () => {
  it.effect(
    "T adds a 3 s FLICKER title at the playhead and opens it, and typing in its text field renames the block with one updateTitle, without firing shortcuts",
    () =>
      Effect.gen(function* addsAndTypes() {
        const s = yield* opened(twoClips);

        const added = Result.getOrThrow(
          addTitle(twoClips, {
            endUs: 5_000_000,
            startUs: 2_000_000,
            text: "TITLE",
          })
        );

        s.type(HtmlLocator.role("slider", { name: "Playhead" }), "2000000")
          .fireDocument("keydown", { key: "t" })
          .expect(block(1))
          .toHaveAccessibleName("Title 1: TITLE · FLICKER · UNDER")
          .expect(textField)
          .toHaveValue("TITLE")
          .resolve(
            sent(
              Edits.AddTitle.make({
                ...DEFAULT_TITLE_LOOK,
                endUs: 5_000_000,
                startUs: 2_000_000,
                text: "TITLE",
              })
            ),
            snapshotOf(added)
          )
          .resolve(HtmlCommand.Focus, { found: true })
          .resolve(HtmlCommand.Select, { found: true })
          .type(textField, "LAAX\n2026")
          .expect(block(1))
          .toHaveAccessibleName("Title 1: LAAX / 2026 · FLICKER · UNDER")
          .fireDocument("keydown", { editable: true, key: "t" })
          .expectIgnored()
          .fireDocument("keydown", { editable: true, key: "s" })
          .expectIgnored()
          .change(textField, "LAAX\n2026")
          .resolve(
            sent(
              Edits.UpdateTitle.make({ text: "LAAX\n2026", titleId: FIRST })
            ),
            snapshotOf(added)
          );
      })
  );

  it.effect(
    "dragging a title moves it with one moveTitle on release, snapping its start to the cut",
    () =>
      Effect.gen(function* dragsTitle() {
        const s = yield* opened(titled);

        s.fire(block(1), "pointerdown", pointer(50))
          .fire(block(1), "pointermove", pointer(300))
          .fire(block(1), "pointermove", pointer(545))
          .expect(HtmlLocator.role("status", { name: "Title time" }))
          .toHaveText("IN 0:10.0OUT 0:13.0LEN 0:03.0")
          .fire(block(1), "pointerup", pointer(545))
          .resolve(
            sent(
              Edits.MoveTitle.make({
                endUs: 13_000_000,
                startUs: 10_000_000,
                titleId: FIRST,
              })
            ),
            snapshotOf(titled)
          );
      })
  );

  it.effect(
    "the TITLE panel sets the style and layer, and REMOVE TITLE takes it off",
    () =>
      Effect.gen(function* editsInPanel() {
        const s = yield* opened(titled);

        s.click(block(1))
          .expect(panel)
          .toExist()
          .change(
            Locator.inside(
              panel,
              HtmlLocator.role("combobox", { name: "STYLE" })
            ),
            "TYPEWRITER"
          )
          .expect(block(1))
          .toHaveAccessibleName("Title 1: LAAX 2026 · TYPEWRITER · UNDER")
          .change(
            Locator.inside(
              panel,
              HtmlLocator.role("combobox", { name: "LAYER" })
            ),
            "OVER"
          )
          .click(
            Locator.inside(
              panel,
              HtmlLocator.role("button", { name: "Remove title 1" })
            )
          )
          .expect(block(1))
          .toBeAbsent()
          .resolve(
            sent(
              Edits.UpdateTitle.make({ style: "TYPEWRITER", titleId: FIRST })
            ),
            snapshotOf(titled)
          )
          .resolve(
            sent(Edits.UpdateTitle.make({ layer: "OVER", titleId: FIRST })),
            snapshotOf(titled)
          )
          .resolve(
            sent(Edits.RemoveTitle.make({ titleId: FIRST })),
            snapshotOf(twoClips)
          );
      })
  );
});
