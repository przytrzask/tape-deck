// @effect-diagnostics asyncFunction:off -- e2e drives a spawned `tapedeck serve` through the runner's Promise-based test API; there is no Effect runtime at this boundary.
import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

describe("timeline", () => {
  test("split at the playhead, give the second half its own look", async ({
    app,
    screen,
  }) => {
    await app.open("/");
    await screen.getByRole("textbox", "Film name").fill("Timeline test");
    await screen.getByRole("button", "NEW PROJECT").tap();
    await expect(screen.getByRole("heading", "Timeline test")).toBeVisible();

    await screen.getByRole("button", "fixture-trip · NEW").tap();
    await screen.getByRole("button", "Add DJI_20260114203205_0002_D.MP4").tap();

    const lane = screen.getByRole("list", "Video lane");
    const clips = lane.getByRole("button", { exact: false, name: "Clip " });

    await expect(clips).toHaveCount(1);
    await screen.getByRole("slider", "Playhead").fill("500000");
    await screen.getByRole("button", "SPLIT AT PLAYHEAD · S").tap();
    await expect(clips).toHaveCount(2);

    const scope = screen.getByRole("status", "Look scope");

    await scope.getByRole("button", "OWN LOOK").tap();
    await expect(scope).toContainText("OWN LOOK");
    await expect(
      lane.getByRole("button", "Clip 2: DJI_20260114203205_0002_D · OWN LOOK")
    ).toBeVisible();
    await screen
      .getByRole("navigation", "Tape effects")
      .getByRole("button", "008 CRT MONITOR")
      .tap();
    await expect(
      screen.getByRole("list", "Chain").getByRole("listitem")
    ).toHaveCount(1);
    await expect(screen.getByText("r4 · SAVED")).toBeVisible();

    await screen.getByRole("button", "↶ UNDO").tap();
    await expect(
      screen.getByRole("list", "Chain").getByRole("listitem")
    ).toHaveCount(0);
    await expect(scope).toContainText("OWN LOOK");
  });

  test("] trims the end of the clip under the playhead to it", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/");
    await screen.getByRole("textbox", "Film name").fill("Trim test");
    await screen.getByRole("button", "NEW PROJECT").tap();
    await expect(screen.getByRole("heading", "Trim test")).toBeVisible();

    await screen
      .getByRole("button", { exact: false, name: "fixture-trip" })
      .tap();
    await screen.getByRole("button", "Add DJI_20260114203205_0002_D.MP4").tap();

    const lane = screen.getByRole("list", "Video lane");

    await expect(lane.getByText("0:00.0–0:01.0")).toBeVisible();
    await screen.getByRole("slider", "Playhead").fill("600000");
    await browser.keyboard.press("]");
    await expect(lane.getByText("0:00.0–0:00.6")).toBeVisible();
    await expect(screen.getByText("r2 · SAVED")).toBeVisible();
  });
});
