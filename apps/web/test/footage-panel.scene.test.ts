import { describe, expect, it } from "@effect/vitest";
import { FootageUnavailable, TripSummary } from "@tape-deck/domain";
import { Cause, Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  FOOTAGE_RETRY,
  retryWhileOffline,
} from "../src/client/footage-offline.js";
import { RequestFailed } from "../src/client/request-failed.js";
import { FootagePanelNoDeps } from "../src/views/footage-panel.js";

const offline = new FootageUnavailable({
  folder: "/Volumes/documents/video",
  message:
    "Footage folder not available: /Volumes/documents/video is missing. Fix: mount the NAS.",
});

const trips = Schema.decodeSync(Schema.Array(TripSummary))([
  { id: "LAAX", indexed: true },
  { id: "bcn2026", indexed: false },
]);

const offlineNotice = HtmlLocator.role("alert", {
  name: "Footage folder not available",
});

describe("FootagePanel", () => {
  it.effect(
    "says the footage folder is not available and that it keeps retrying",
    () =>
      Effect.gen(function* showsOffline() {
        const s = yield* HtmlScene.make(FootagePanelNoDeps, { used: [] });

        s.loadFailed("trips", offline)
          .expect(offlineNotice)
          .toExist()
          .expect(Locator.text("Footage folder not available"))
          .toExist()
          .expect(
            Locator.text(
              "/Volumes/documents/video · retrying every 10 seconds. Prepared clips and saved projects keep working."
            )
          )
          .toExist()
          .loaded("trips", trips)
          .expect(offlineNotice)
          .toBeAbsent()
          .expect(HtmlLocator.role("button", { name: "LAAX" }))
          .toExist();
      })
  );

  it.effect("shows any other failure as its message", () =>
    Effect.gen(function* showsOtherFailure() {
      const s = yield* HtmlScene.make(FootagePanelNoDeps, { used: [] });

      s.loadFailed(
        "trips",
        new RequestFailed({ message: "The host did not answer." })
      )
        .expect(offlineNotice)
        .toBeAbsent()
        .expect(Locator.text("The host did not answer."))
        .toExist();
    })
  );

  it("refetches every 10 seconds only while the footage folder is offline", () => {
    expect(retryWhileOffline(AsyncResult.failure(Cause.fail(offline)))).toBe(
      FOOTAGE_RETRY
    );
    expect(
      retryWhileOffline(
        AsyncResult.failure(
          Cause.fail(new RequestFailed({ message: "The host did not answer." }))
        )
      )
    ).toBeUndefined();
    expect(retryWhileOffline(AsyncResult.success(trips))).toBeUndefined();
  });
});
