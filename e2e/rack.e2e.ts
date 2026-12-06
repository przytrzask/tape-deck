// @effect-diagnostics asyncFunction:off -- e2e drives a spawned `tapedeck serve` through the runner's Promise-based test API; there is no Effect runtime at this boundary.
import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

describe("effects rack", () => {
  test("clicks toggle effects, and overlay layers stack", async ({
    app,
    screen,
  }) => {
    await app.open("/");
    await screen.getByRole("textbox", "Film name").fill("Rack test");
    await screen.getByRole("button", "NEW PROJECT").tap();
    await expect(screen.getByRole("heading", "Rack test")).toBeVisible();

    const rack = screen.getByRole("navigation", "Tape effects");
    const chips = screen.getByRole("list", "Chain").getByRole("listitem");
    const vhsTape = rack.getByRole("button", "001 VHS TAPE");
    const overlay = rack.getByRole("button", "011 OVERLAY LAYER");

    await vhsTape.tap();
    await expect(chips).toHaveCount(1);
    await vhsTape.tap();
    await expect(chips).toHaveCount(0);

    await overlay.tap();
    await overlay.tap();
    await expect(chips).toHaveCount(2);
    await expect(screen.getByText("r4 · SAVED")).toBeVisible();
  });
});
