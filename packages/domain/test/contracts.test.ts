import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import {
  contracts,
  getProjectContract,
  setLookContract,
  toggleEffectContract,
  getJobContract,
  listClipsContract,
  listProjectsContract,
  prepareClipContract,
  setClockFixContract,
} from "../src/contracts.js";

const wire = Schema.fromJsonString(listProjectsContract.output);

const wireProperty = <Type, Encoded>(
  name: string,
  schema: Schema.Codec<Type, Encoded>
) => {
  const wireOf = Schema.fromJsonString(Schema.toCodecJson(schema));

  it.effect.prop(
    `${name} survives the JSON wire unchanged`,
    { value: schema },
    ({ value }) =>
      Effect.gen(function* roundTripsValue() {
        const text = yield* Schema.encodeEffect(wireOf)(value);
        const back = yield* Schema.decodeEffect(wireOf)(text);

        expect(
          JSON.parse(yield* Schema.encodeEffect(wireOf)(back))
        ).toStrictEqual(JSON.parse(text));
      }),
    { arbitrary: { runs: 30 } }
  );
};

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
        const back = yield* Schema.decodeEffect(wire)(text);

        expect(
          JSON.parse(yield* Schema.encodeEffect(wire)(back))
        ).toStrictEqual(JSON.parse(text));
      }),
    { arbitrary: { runs: 50 } }
  );

  wireProperty("listClips output", listClipsContract.output);
  wireProperty("setClockFix input", setClockFixContract.input);
  wireProperty("prepareClip output", prepareClipContract.output);
  wireProperty("getJob output", getJobContract.output);
  wireProperty("getProject output", getProjectContract.output);
  wireProperty("setLook input", setLookContract.input);
  wireProperty("toggleEffect input", toggleEffectContract.input);
});
