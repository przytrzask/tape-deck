// @effect-diagnostics asyncFunction:off -- e2e drives a spawned `tapedeck serve` through the runner's Promise-based test API; there is no Effect runtime at this boundary.
import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

describe("transitions", () => {
  test("pick a tape transition on a cut, and set the film's default for the others", async ({
    app,
    screen,
  }) => {
    await app.open("/");
    await screen.getByRole("textbox", "Film name").fill("Transitions test");
    await screen.getByRole("button", "NEW PROJECT").tap();
    await expect(screen.getByRole("heading", "Transitions test")).toBeVisible();

    await screen.getByRole("button", "fixture-trip · NEW").tap();
    await screen.getByRole("button", "Add DJI_20260114203205_0002_D.MP4").tap();
    await screen.getByRole("button", "Add DJI_20260114203205_0002_D.MP4").tap();
    await screen.getByRole("button", "Add DJI_20260114203205_0002_D.MP4").tap();

    const cuts = screen.getByRole("list", "Cuts");

    await expect(
      cuts.getByRole("button", { exact: false, name: "Cut after clip " })
    ).toHaveCount(2);

    await cuts
      .getByRole("button", "Cut after clip 1: CUT (film default)")
      .tap();
    await screen
      .getByRole("menu", "Transition after DJI_20260114203205_0002_D")
      .getByRole("menuitemradio", "◐ FADE TO BLACK")
      .tap();
    await expect(
      cuts.getByRole("button", "Cut after clip 1: FADE TO BLACK")
    ).toBeVisible();

    await screen.getByRole("combobox", "CUTS").selectOption("TRACKING GLITCH");
    await expect(
      cuts.getByRole(
        "button",
        "Cut after clip 2: TRACKING GLITCH (film default)"
      )
    ).toBeVisible();
    await expect(
      cuts.getByRole("button", "Cut after clip 1: FADE TO BLACK")
    ).toBeVisible();
    await expect(screen.getByText("r5 · SAVED")).toBeVisible();

    await expect(screen.getByLabel("Music lane")).toContainText("NO MUSIC");
  });
});
