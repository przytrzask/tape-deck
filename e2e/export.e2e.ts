// @effect-diagnostics asyncFunction:off -- e2e drives a spawned `tapedeck serve` through the runner's Promise-based test API; there is no Effect runtime at this boundary.
import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

describe("export", () => {
  test("export the film on the host and list the MP4 with its version", async ({
    app,
    screen,
  }) => {
    await app.open("/");
    await screen.getByRole("textbox", "Film name").fill("Export test");
    await screen.getByRole("button", "NEW PROJECT").tap();
    await expect(screen.getByRole("heading", "Export test")).toBeVisible();

    await screen.getByRole("button", "fixture-trip · NEW").tap();
    await screen.getByRole("button", "Add DJI_20260114203205_0002_D.MP4").tap();
    await expect(
      screen
        .getByRole("list", "Video lane")
        .getByRole("button", { exact: false, name: "Clip " })
    ).toHaveCount(1);

    const panel = screen.getByRole("region", "Export");

    await expect(panel).toContainText("No exports yet");
    await panel.getByRole("button", "EXPORT FILM").tap();
    await expect(panel.getByRole("link", "export-test-v1.mp4")).toBeVisible();
    await expect(panel).toContainText("EXPORT DONE");
    await expect(panel).toContainText("1080p · 30 FPS · 00:01");
    await expect(screen.getByRole("region", "Versions")).toContainText(
      "exported v1"
    );
  });
});
