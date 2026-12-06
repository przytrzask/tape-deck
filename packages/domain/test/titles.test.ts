import { describe, expect, it } from "@effect/vitest";
import { Effect, Match, Result, Schema } from "effect";

import {
  addClip,
  createProject,
  filmLengthUs,
  setSettings,
} from "../src/edits.js";
import { planProject } from "../src/film.js";
import { ClipId } from "../src/footage.js";
import { Micros, ProjectId } from "../src/ids.js";
import { Project } from "../src/project.js";
import type { ProjectValue } from "../src/project.js";
import {
  addTitle,
  moveTitle,
  removeTitle,
  updateTitle,
} from "../src/title-edits.js";
import {
  DEFAULT_TITLE_LOOK,
  MIN_TITLE_US,
  TitleFont,
  TitleId,
  TitleLayer,
  TitlePosition,
  TitleSize,
  TitleStyle,
  titleMomentAt,
  titlesAt,
} from "../src/titles.js";
import type { TitleValue } from "../src/titles.js";

const FILM_US = 9_000_000;

const empty = createProject({ id: ProjectId.make("laax-2026"), name: "LAAX" });

const film = Result.getOrThrow(
  addClip(empty, {
    clipId: ClipId.make("LAAX/DJI_0012.MP4"),
    durationUs: FILM_US,
  })
);

const Time = Schema.Finite.check(
  Schema.isBetween({ maximum: FILM_US * 1.2, minimum: -1_000_000 })
);

const Pick = Schema.Int.check(Schema.isBetween({ maximum: 1000, minimum: 0 }));

const Words = Schema.Literals(["LAAX 2026", "", "   ", "LAAX\n2026", "x"]);

const Step = Schema.Union([
  Schema.TaggedStruct("Add", { end: Time, start: Time, text: Words }),
  Schema.TaggedStruct("Move", { end: Time, pick: Pick, start: Time }),
  Schema.TaggedStruct("Update", {
    font: TitleFont,
    layer: TitleLayer,
    pick: Pick,
    position: TitlePosition,
    size: TitleSize,
    style: TitleStyle,
    text: Words,
  }),
  Schema.TaggedStruct("Remove", { pick: Pick }),
]);

type StepValue = typeof Step.Type;

const Steps = Schema.Array(Step).check(Schema.isMaxLength(25));

const titleAt = (project: ProjectValue, pick: number) =>
  project.titles[pick % Math.max(1, project.titles.length)];

const attempt = (
  project: ProjectValue,
  step: StepValue
): Result.Result<ProjectValue, unknown> | undefined =>
  Match.value(step).pipe(
    Match.tagsExhaustive({
      Add: ({ end, start, text }) =>
        addTitle(project, {
          endUs: Math.round(end),
          startUs: Math.round(start),
          text,
        }),
      Move: ({ end, pick, start }) => {
        const title = titleAt(project, pick);

        return title === undefined
          ? undefined
          : moveTitle(project, {
              endUs: Math.round(end),
              startUs: Math.round(start),
              titleId: title.id,
            });
      },
      Remove: ({ pick }) => {
        const title = titleAt(project, pick);

        return title === undefined
          ? undefined
          : removeTitle(project, { titleId: title.id });
      },
      Update: ({ pick, text, ...look }) => {
        const title = titleAt(project, pick);

        return title === undefined
          ? undefined
          : updateTitle(project, { ...look, text, titleId: title.id });
      },
    })
  );

const inside = (title: TitleValue, filmUs: number) =>
  title.startUs >= 0 &&
  title.endUs <= filmUs &&
  title.endUs - title.startUs >= MIN_TITLE_US &&
  title.text.trim() !== "";

describe("title edits", () => {
  it.effect.prop(
    "keep every title inside the film with some text, touch nothing else, and refuse with a Fix",
    { steps: Steps },
    ({ steps }) =>
      Effect.sync(() => {
        let project = film;

        for (const step of steps) {
          const result = attempt(project, step);

          if (result !== undefined && Result.isFailure(result)) {
            expect(String(result.failure)).toContain("Fix:");
          }

          const before = project;

          const next =
            result === undefined
              ? before
              : Result.getOrElse(result, () => before);

          expect({ ...next, titles: [] }).toEqual({ ...before, titles: [] });
          expect(
            next.titles.every((title) => inside(title, filmLengthUs(next)))
          ).toBe(true);
          expect(new Set(next.titles.map((title) => title.id)).size).toBe(
            next.titles.length
          );
          expect(Schema.is(Project)(next)).toBe(true);
          project = next;
        }
      })
  );

  it("adds with the defaults, as the last title with the next free id", () => {
    const one = Result.getOrThrow(
      addTitle(film, { endUs: 3_000_000, startUs: 0, text: "LAAX 2026" })
    );

    const two = Result.getOrThrow(
      addTitle(one, {
        endUs: 9_000_000,
        layer: "OVER",
        startUs: 6_000_000,
        style: "TYPEWRITER",
        text: "THE END",
      })
    );

    expect(two.titles.map((title) => title.id)).toEqual(["title-1", "title-2"]);
    expect(two.titles[0]).toEqual({
      ...DEFAULT_TITLE_LOOK,
      endUs: 3_000_000,
      id: "title-1",
      startUs: 0,
      text: "LAAX 2026",
    });
    expect(two.titles[1]).toMatchObject({ layer: "OVER", style: "TYPEWRITER" });

    const gone = Result.getOrThrow(
      removeTitle(two, { titleId: TitleId.make("title-1") })
    );

    const three = Result.getOrThrow(
      addTitle(gone, { endUs: 1_000_000, startUs: 0, text: "AGAIN" })
    );

    expect(three.titles.map((title) => title.id)).toEqual([
      "title-2",
      "title-3",
    ]);
  });

  it("refuses a title on a film without clips, and one past the film's end", () => {
    expect(
      Result.isFailure(
        addTitle(empty, { endUs: 3_000_000, startUs: 0, text: "LAAX" })
      )
    ).toBe(true);
    expect(
      Result.isFailure(
        addTitle(film, { endUs: FILM_US + 1, startUs: 0, text: "LAAX" })
      )
    ).toBe(true);
  });

  it.effect.prop(
    "never move when the frame rate changes",
    { fps: Schema.Literals([25, 30, 60]), start: Time },
    ({ fps, start }) =>
      Effect.sync(() => {
        const startUs = Math.max(
          0,
          Math.min(FILM_US - 1_000_000, Math.round(start))
        );

        const titled = Result.getOrThrow(
          addTitle(film, { endUs: startUs + 1_000_000, startUs, text: "LAAX" })
        );

        const changed = setSettings(titled, { settings: { fps } });

        expect(changed.titles).toEqual(titled.titles);
        expect(planProject(changed).titles).toEqual(titled.titles);
      })
  );

  it("decode a project saved before titles as one without titles", () => {
    const { titles, ...saved } = Schema.encodeSync(Project)(film);

    expect(titles).toEqual([]);
    expect(Schema.decodeSync(Project)(saved).titles).toEqual([]);
  });
});

describe("title timing", () => {
  const title: TitleValue = {
    ...DEFAULT_TITLE_LOOK,
    endUs: Micros.make(4_000_000),
    id: TitleId.make("title-1"),
    startUs: Micros.make(1_000_000),
    text: "LAAX",
  };

  it.effect.prop(
    "reveal from 0 to 1 coming in, hold at 1, and go back to 0 going out, only inside the title",
    { t: Time },
    ({ t }) =>
      Effect.sync(() => {
        const tUs = Math.round(t);
        const moment = titleMomentAt(title, tUs);

        if (tUs < title.startUs || tUs >= title.endUs) {
          expect(moment).toBeUndefined();

          return;
        }

        expect(moment?.reveal).toBeGreaterThanOrEqual(0);
        expect(moment?.reveal).toBeLessThanOrEqual(1);

        const elapsed = tUs - title.startUs;
        const left = title.endUs - tUs;

        if (elapsed >= title.inUs && left >= title.outUs) {
          expect(moment).toMatchObject({ phase: "hold", reveal: 1 });
        } else if (elapsed < title.inUs) {
          expect(moment?.reveal).toBeCloseTo(elapsed / title.inUs, 9);
        } else {
          expect(moment?.reveal).toBeCloseTo(left / title.outUs, 9);
        }
      })
  );

  it("share a short title between coming in and going out", () => {
    const short = { ...title, endUs: Micros.make(title.startUs + 600_000) };

    expect(titleMomentAt(short, title.startUs + 300_000)?.reveal).toBeCloseTo(
      1,
      6
    );
    expect(titleMomentAt(short, title.startUs + 150_000)?.reveal).toBeCloseTo(
      0.5,
      6
    );
    expect(titlesAt([short], title.startUs + 150_000, 500_000)).toEqual([]);
  });
});
