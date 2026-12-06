import { describe, it } from "@effect/vitest";
import {
  AssetId,
  ClipId,
  Micros,
  ProjectId,
  Revision,
  TimelineClipId,
  addClip,
  createProject,
  setMusic,
  setTransition,
} from "@tape-deck/domain";
import type {
  MusicSummaryValue,
  ProjectSnapshotValue,
  ProjectValue,
} from "@tape-deck/domain";
import { Effect, Result } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { Edits } from "../src/client/edit.js";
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

const REBORN = AssetId.make(
  "EZCO-ElleAzar/08_ElleAzar_Reborn_Instrumental.wav"
);

const addOne = (project: ProjectValue) =>
  Result.getOrThrow(addClip(project, { clipId, durationUs: LENGTH_US }));

const twoClips = addOne(
  addOne(createProject({ id: projectId, name: "LAAX test" }))
);

const tracks: readonly MusicSummaryValue[] = [
  {
    durationUs: Micros.make(201_000_000),
    folder: "EZCO-ElleAzar",
    id: REBORN,
    instrumental: true,
    name: "08_ElleAzar_Reborn_Instrumental.wav",
    preview: "none",
    title: "ElleAzar · Reborn (instrumental)",
  },
];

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

const opened = Effect.gen(function* openEditor() {
  const s = yield* HtmlScene.make(EditorNoDeps, { projectId });

  return s
    .loaded("music", tracks)
    .loaded("overlays", [])
    .resolve(LoadProject, snapshotOf(twoClips))
    .mounted(EngineStage, StageEvents.Started.make({ renderer: "webgl2" }))
    .mounted(TrackWidth, 1000);
});

const cut = (name: string | RegExp) =>
  Locator.inside(
    HtmlLocator.role("list", { name: "Cuts" }),
    HtmlLocator.role("button", { name })
  );

const menu = HtmlLocator.role("menu", { name: /^Transition after /u });

const option = (name: string) =>
  Locator.inside(menu, HtmlLocator.role("menuitemradio", { name }));

const first = TimelineClipId.make("clip-1");

describe("Transitions and music", () => {
  it.effect(
    "a cut marker opens the picker, and picking TRACKING GLITCH sends one setTransition and closes it",
    () =>
      Effect.gen(function* picksTransition() {
        const s = yield* opened;

        const glitch = Result.getOrThrow(
          setTransition(twoClips, {
            timelineClipId: first,
            transition: "TRACKING_GLITCH",
          })
        );

        s.expect(menu)
          .toHaveCount(0)
          .click(cut("Cut after clip 1: CUT (film default)"))
          .expect(menu)
          .toHaveCount(1)
          .expect(option("FILM DEFAULT · CUT"))
          .toHaveAttribute("aria-checked", "true")
          .click(option("≋ TRACKING GLITCH"))
          .expect(menu)
          .toHaveCount(0)
          .expect(cut("Cut after clip 1: TRACKING GLITCH"))
          .toHaveCount(1)
          .resolve(
            sendCommand(
              projectId,
              Edits.SetTransition.make({
                timelineClipId: first,
                transition: "TRACKING_GLITCH",
              })
            ),
            snapshotOf({ ...glitch, revision: Revision.make(3) })
          );
      })
  );

  it.effect(
    "the film's CUTS setting changes every cut without its own transition",
    () =>
      Effect.gen(function* setsDefault() {
        const s = yield* opened;

        s.change(HtmlLocator.label("CUTS"), "STATIC")
          .expect(cut("Cut after clip 1: STATIC (film default)"))
          .toHaveCount(1)
          .resolve(
            SendEdit,
            snapshotOf(
              Result.getOrThrow(
                setTransition(
                  { ...twoClips, revision: Revision.make(3) },
                  { transition: "STATIC" }
                )
              )
            )
          );
      })
  );

  it.effect(
    "picking a track in the music panel sends setMusic and shows it on the MUSIC lane",
    () =>
      Effect.gen(function* picksMusic() {
        const s = yield* opened;

        const withMusic = Result.getOrThrow(
          setMusic(twoClips, { assetId: REBORN })
        );

        s.expect(HtmlLocator.label("Music lane"))
          .toHaveText(/NO MUSIC/u)
          .change(HtmlLocator.label("TRACK"), REBORN)
          .expect(
            HtmlLocator.label(
              "Music: EZCO-ElleAzar/08_ElleAzar_Reborn_Instrumental.wav at 100 %"
            )
          )
          .toHaveCount(1)
          .resolve(
            sendCommand(
              projectId,
              Edits.SetMusic.make({ assetId: REBORN, gain: null })
            ),
            {
              ...snapshotOf({ ...withMusic, revision: Revision.make(3) }),
              music: {
                assetId: REBORN,
                durationUs: Micros.make(201_000_000),
                preview: "ready",
                previewUrl:
                  "/media/music/EZCO-ElleAzar/08_ElleAzar_Reborn_Instrumental.wav/preview.m4a",
                title: "ElleAzar · Reborn (instrumental)",
              },
            }
          )
          .expect(
            HtmlLocator.label(
              "Music: ElleAzar · Reborn (instrumental) at 100 %"
            )
          )
          .toHaveCount(1);
      })
  );
});
