// @effect-diagnostics asyncFunction:off nodeBuiltinImport:off globalFetch:off -- e2e drives a spawned `tapedeck serve` through the runner's Promise-based test API and renames its fixture footage folder with node:fs; there is no Effect runtime at this boundary.
import { existsSync, renameSync } from "node:fs";
import path from "node:path";

import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

const CLIP = "DJI_20260114203205_0002_D.MP4";

describe("footage offline", () => {
  test("with the footage folder gone, the panel says so and keeps retrying, and the prepared clip still plays", async ({
    app,
    screen,
  }) => {
    const { port } = new URL(app.baseUrl);
    const footage = path.resolve(".e2e", "footage", port);
    const parked = `${footage}-unmounted`;

    if (!existsSync(footage)) {
      throw new Error(
        `The e2e footage folder ${footage} does not exist. Fix: run the test through pnpm e2e from the repo root.`
      );
    }

    await app.open("/");
    await screen.getByRole("textbox", "Film name").fill("Offline test");
    await screen.getByRole("button", "NEW PROJECT").tap();
    await expect(screen.getByRole("heading", "Offline test")).toBeVisible();

    await screen
      .getByRole("button", { exact: false, name: "fixture-trip" })
      .tap();
    await screen.getByRole("button", `Add ${CLIP}`).tap();

    const lane = screen.getByRole("list", "Video lane");

    await expect(
      lane.getByRole("button", { exact: false, name: "Clip " })
    ).toHaveCount(1);
    await expect(screen.getByRole("button", `Add ${CLIP}`)).toContainText(
      "READY",
      { timeout: 30_000 }
    );

    renameSync(footage, parked);

    try {
      await app.open("/?footage=offline#/projects/offline-test");

      const notice = screen.getByRole("alert", "Footage folder not available");

      await expect(notice).toBeVisible({ timeout: 15_000 });
      await expect(notice).toContainText("retrying every 10 seconds");
      await expect(
        lane.getByRole("button", { exact: false, name: "Clip " })
      ).toHaveCount(1);

      const preview = await fetch(
        `${app.baseUrl}/media/clips/fixture-trip/${CLIP}/preview.mp4`,
        { headers: { range: "bytes=0-1023" } }
      );

      expect(preview.status).toBe(206);

      await screen.getByRole("button", "PLAY").tap();
      await expect(screen.getByRole("button", "PAUSE")).toBeVisible();
      await expect(screen.getByText(" FPS · ", { exact: false })).toBeVisible();
    } finally {
      renameSync(parked, footage);
    }

    await expect(
      screen.getByRole("button", { exact: false, name: "fixture-trip" })
    ).toBeVisible({ timeout: 20_000 });
    await expect(
      screen.getByRole("alert", "Footage folder not available")
    ).not.toBeVisible();
  });
});
