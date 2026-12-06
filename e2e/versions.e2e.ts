// @effect-diagnostics asyncFunction:off -- e2e drives a spawned `tapedeck serve` through the runner's Promise-based test API; there is no Effect runtime at this boundary.
import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

describe("versions", () => {
  test("save a version, change the look, and restore it", async ({
    app,
    screen,
  }) => {
    await app.open("/");
    await screen.getByRole("textbox", "Film name").fill("Versions test");
    await screen.getByRole("button", "NEW PROJECT").tap();
    await expect(screen.getByRole("heading", "Versions test")).toBeVisible();

    const versions = screen.getByRole("region", "Versions");
    const listed = versions.getByRole("listitem");
    const chips = screen.getByRole("list", "Chain").getByRole("listitem");

    await expect(versions).toContainText("No versions yet");
    await versions.getByRole("textbox", "Version label").fill("first cut");
    await versions.getByRole("button", "SAVE VERSION").tap();
    await expect(listed).toHaveCount(1);

    await screen
      .getByRole("navigation", "Tape effects")
      .getByRole("button", "008 CRT MONITOR")
      .tap();
    await expect(chips).toHaveCount(1);
    await expect(screen.getByText("r1 · SAVED")).toBeVisible();

    await versions.getByRole("button", "Restore first cut").tap();
    await expect(chips).toHaveCount(0);
    await expect(listed).toHaveCount(2);
    await expect(versions).toContainText("before restoring 0001 · first cut");

    await screen.getByRole("button", "↶ UNDO").tap();
    await expect(chips).toHaveCount(1);
  });
});
