import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { contracts, listProjectsContract } from "../src/contracts.js";

const wire = Schema.fromJsonString(listProjectsContract.output);

const same = Schema.toEquivalence(listProjectsContract.output);

describe("contracts", () => {
  it("give every projection a distinct name", () => {
    const names = contracts.map((contract) => contract.name);

    expect(new Set(names).size).toBe(names.length);
  });

  it.effect.prop(
    "listProjects output survives the JSON wire unchanged",
    { projects: listProjectsContract.output },
    ({ projects }) =>
      Effect.gen(function* roundTrips() {
        const text = yield* Schema.encodeEffect(wire)(projects);

        expect(same(yield* Schema.decodeEffect(wire)(text), projects)).toBe(
          true
        );
      }),
    { arbitrary: { runs: 50 } }
  );
});
