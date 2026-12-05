import { describe, it } from "@effect/vitest";
import { ProjectSummary } from "@tape-deck/domain/contracts";
import { Effect, Schema } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ProjectListNoDeps } from "../src/views/project-list.js";

const projects = Schema.decodeSync(Schema.Array(ProjectSummary))([
  { id: "laax-2026", name: "LAAX 2026", revision: 4 },
  { id: "bcn-2026", name: "Barcelona", revision: 1 },
]);

describe("ProjectList", () => {
  it.effect("says there are no projects yet when the host has none", () =>
    Effect.gen(function* showsEmptyList() {
      const s = yield* HtmlScene.make(ProjectListNoDeps, {});

      s.expect(Locator.text("Loading…"))
        .toExist()
        .loaded("projects", [])
        .expect(Locator.text("No projects yet"))
        .toExist()
        .expect(HtmlLocator.role("listitem"))
        .toBeAbsent();
    })
  );

  it.effect("lists each project by name with its revision", () =>
    Effect.gen(function* listsProjects() {
      const s = yield* HtmlScene.make(ProjectListNoDeps, {});

      s.loaded("projects", projects)
        .expect(HtmlLocator.role("listitem"))
        .toHaveCount(2)
        .expect(Locator.text("LAAX 2026"))
        .toExist()
        .expect(Locator.text("Barcelona"))
        .toExist()
        .expect(Locator.text("No projects yet"))
        .toBeAbsent();
    })
  );
});
