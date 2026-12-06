import { describe, expect, it } from "@effect/vitest";
import { ExportSummary, Job, ProjectId } from "@tape-deck/domain";
import type { JobValue } from "@tape-deck/domain";
import { Effect, Schema } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  ExportPanelMessage,
  ExportPanelNoDeps,
  exportStage,
  startCommand,
} from "../src/views/export-panel.js";

const projectId = ProjectId.make("laax-test");

const job = (progress: number, change: Partial<JobValue> = {}): JobValue =>
  Schema.decodeSync(Job)({
    id: "job-4",
    kind: "export",
    progress,
    state: "running",
    subject: projectId,
    ...change,
  });

const exported = Schema.decodeSync(
  Schema.toCodecJson(Schema.Array(ExportSummary))
)([
  {
    file: "/data/projects/laax-test/exports/laax-test-v1.mp4",
    filmUs: 25_000_000,
    fps: 30,
    frames: 750,
    height: 1080,
    name: "laax-test-v1.mp4",
    number: 1,
    projectId,
    savedAt: "2026-12-06T02:30:00.000Z",
    seconds: 19.6,
    sizeBytes: 65_140_071,
    url: "/media/exports/laax-test/laax-test-v1.mp4",
    versionId: "0003-exported-v1",
    width: 1920,
  },
]);

const SUBSCRIPTION = `export-jobs:${JSON.stringify(projectId)}`;

const exportButton = HtmlLocator.role("button", { name: "EXPORT FILM" });

const progressBar = HtmlLocator.role("progressbar", {
  name: "Export progress",
});

describe("ExportPanel", () => {
  it.effect(
    "starts an export, follows its progress from the host and links the file when it is done",
    () =>
      Effect.gen(function* followsExport() {
        const s = yield* HtmlScene.make(ExportPanelNoDeps, { projectId });

        s.loaded("exports", [])
          .expect(Locator.text("No exports yet"))
          .toExist()
          .click(exportButton)
          .resolve(startCommand(projectId), job(0, { state: "queued" }))
          .expect(Locator.text("WAITING FOR THE EXPORT BEFORE IT · 0 %"))
          .toExist()
          .subscription(
            SUBSCRIPTION,
            ExportPanelMessage.ReceivedJob({ job: job(0.05) })
          )
          .expect(progressBar)
          .toHaveAttribute("aria-valuenow", "5")
          .expect(Locator.text("EXPORT COPIES · 5 %"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "EXPORTING…" }))
          .toHaveAttribute("disabled")
          .expect(HtmlLocator.role("button", { name: "CANCEL" }))
          .toExist()
          .subscription(
            SUBSCRIPTION,
            ExportPanelMessage.ReceivedJob({
              job: job(1, { state: "done" }),
            })
          )
          .loaded("exports", exported)
          .expect(Locator.text("EXPORT DONE"))
          .toExist()
          .expect(HtmlLocator.role("link", { name: "laax-test-v1.mp4" }))
          .toHaveAttribute("href", "/media/exports/laax-test/laax-test-v1.mp4")
          .expect(HtmlLocator.role("button", { name: "CANCEL" }))
          .toBeAbsent();
      })
  );

  it.effect(
    "shows why a waiting export waits, and a failed one's reason as an alert",
    () =>
      Effect.gen(function* showsReasons() {
        const s = yield* HtmlScene.make(ExportPanelNoDeps, { projectId });

        s.loaded("exports", [])
          .subscription(
            SUBSCRIPTION,
            ExportPanelMessage.ReceivedJob({
              job: job(0, {
                message:
                  "Waiting, retrying every 10 seconds: Footage folder not available.",
              }),
            })
          )
          .expect(Locator.text("WAITING · 0 %"))
          .toExist()
          .expect(HtmlLocator.role("status"))
          .toHaveText(/Footage folder not available/u)
          .subscription(
            SUBSCRIPTION,
            ExportPanelMessage.ReceivedJob({
              job: job(0.4, {
                message: "The host renderer failed. Fix: try again.",
                state: "failed",
              }),
            })
          )
          .expect(HtmlLocator.role("alert"))
          .toHaveText(/Fix: try again/u)
          .expect(exportButton)
          .toExist();
      })
  );

  it("names each stage of the export from its progress", () => {
    expect(
      [0, 0.1, 0.2, 0.5, 0.9, 0.95].map((progress) =>
        exportStage(job(progress))
      )
    ).toEqual([
      "EXPORT COPIES",
      "EXPORT COPIES",
      "RENDERING FRAMES",
      "RENDERING FRAMES",
      "MIXING SOUND",
      "MIXING SOUND",
    ]);
    expect(exportStage(job(0, { state: "queued" }))).toBe(
      "WAITING FOR THE EXPORT BEFORE IT"
    );
  });
});
