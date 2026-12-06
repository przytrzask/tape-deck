import { describe, it } from "@effect/vitest";
import { ProjectId, Revision, VersionSummary } from "@tape-deck/domain";
import { Effect, Schema } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  VersionsPanelEvents,
  VersionsPanelNoDeps,
  saveCommand,
} from "../src/views/versions-panel.js";

const projectId = ProjectId.make("laax-test");

const versions = Schema.decodeSync(
  Schema.toCodecJson(Schema.Array(VersionSummary))
)([
  {
    clips: 4,
    filmUs: 42_000_000,
    id: "0002-before-restoring-0001-agent-first-cut",
    label: "before restoring 0001 · agent: first cut",
    number: 2,
    projectId,
    revision: 12,
    savedAt: "2026-12-06T01:20:00.000Z",
  },
  {
    clips: 3,
    filmUs: 31_000_000,
    id: "0001-agent-first-cut",
    label: "agent: first cut",
    number: 1,
    projectId,
    revision: 7,
    savedAt: "2026-12-06T01:00:00.000Z",
  },
]);

const [beforeRestore, firstCut] = versions;

const restore = (label: string) =>
  HtmlLocator.role("button", { name: `Restore ${label}` });

const items = Locator.inside(
  HtmlLocator.role("list", { name: "Versions" }),
  HtmlLocator.role("listitem")
);

describe("VersionsPanel", () => {
  it.effect("lists versions newest first and restores the one clicked", () =>
    Effect.gen(function* restoresVersion() {
      const s = yield* HtmlScene.make(VersionsPanelNoDeps, { projectId });

      if (firstCut === undefined || beforeRestore === undefined) {
        return;
      }

      s.loaded("versions", versions)
        .expect(items)
        .toHaveCount(2)
        .expect(Locator.text("before restoring 0001 · agent: first cut"))
        .toExist()
        .click(restore("agent: first cut"))
        .emitted(VersionsPanelEvents.Restore({ versionId: firstCut.id }));
    })
  );

  it.effect("saves the typed label as a version and lists it again", () =>
    Effect.gen(function* savesVersion() {
      const s = yield* HtmlScene.make(VersionsPanelNoDeps, { projectId });

      if (firstCut === undefined) {
        return;
      }

      s.loaded("versions", [])
        .expect(Locator.text("No versions yet"))
        .toExist()
        .type(
          HtmlLocator.role("textbox", { name: "Version label" }),
          "  my cut "
        )
        .fire(HtmlLocator.role("form", { name: "Save a version" }), "submit")
        .resolve(saveCommand(projectId, "  my cut "), {
          ...firstCut,
          label: "my cut",
          revision: Revision.make(8),
        })
        .loaded("versions", versions)
        .expect(items)
        .toHaveCount(2);
    })
  );
});
