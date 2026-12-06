// @effect-diagnostics asyncFunction:off -- e2e drives a spawned `tapedeck serve` through the runner's Promise-based test API; there is no Effect runtime at this boundary.
import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

describe("titles", () => {
  test("T adds a title at the playhead, and its text typed in the TITLE panel shows on its block", async ({
    app,
    browser,
    screen,
  }) => {
    await app.open("/");
    await screen.getByRole("textbox", "Film name").fill("Titles test");
    await screen.getByRole("button", "NEW PROJECT").tap();
    await expect(screen.getByRole("heading", "Titles test")).toBeVisible();

    await screen.getByRole("button", "fixture-trip · NEW").tap();
    await screen.getByRole("button", "Add DJI_20260114203205_0002_D.MP4").tap();
    await expect(screen.getByText("r1 · SAVED")).toBeVisible();

    const lane = screen.getByRole("list", "Titles lane");

    await browser.keyboard.press("t");
    await expect(
      lane.getByRole("button", "Title 1: TITLE · FLICKER · UNDER")
    ).toBeVisible();

    const text = screen
      .getByRole("region", "Title")
      .getByRole("textbox", "Title text");

    await expect(text).toHaveValue("TITLE");
    await text.fill("LAAX 2026");
    await browser.keyboard.press("Tab");

    await expect(
      lane.getByRole("button", "Title 1: LAAX 2026 · FLICKER · UNDER")
    ).toBeVisible();
    await expect(screen.getByText("r3 · SAVED")).toBeVisible();
    await expect(
      lane.getByRole("button", { exact: false, name: "Title " })
    ).toHaveCount(1);
  });
});
