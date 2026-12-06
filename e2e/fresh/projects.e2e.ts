// @effect-diagnostics asyncFunction:off -- e2e drives a spawned `tapedeck serve` through the runner's Promise-based test API; there is no Effect runtime at this boundary.
import { describe, test } from "@e2e-dev/web";
import { expect } from "e2e";

describe("project list", () => {
  test("a fresh host shows an empty project list", async ({ app, screen }) => {
    await app.open("/");
    await expect(screen.getByRole("heading", "TAPE DECK")).toBeVisible();
    await expect(screen.getByRole("region", "Projects")).toBeVisible();
    await expect(
      screen.getByText("No projects yet", { exact: false })
    ).toBeVisible();
  });
});
