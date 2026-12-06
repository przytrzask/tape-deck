import { Result } from "effect";

import { filmLengthUs } from "./edits.js";
import type { EditResult } from "./edits.js";
import { EditRejected } from "./errors/edit-rejected.js";
import { Micros } from "./ids.js";
import type { ProjectValue } from "./project.js";
import {
  DEFAULT_TITLE_LOOK,
  MAX_TITLE_ANIMATION_US,
  MAX_TITLE_CHARS,
  MIN_TITLE_US,
  TitleId,
} from "./titles.js";
import type { TitleIdValue, TitleLook, TitleValue } from "./titles.js";

const reject = (project: ProjectValue, message: string): EditResult =>
  Result.fail(new EditRejected({ message, projectId: project.id }));

const titleNumber = (id: TitleIdValue) => Number(id.slice(6));

export const nextTitleId = (project: ProjectValue) =>
  TitleId.make(
    `title-${Math.max(0, ...project.titles.map((title) => titleNumber(title.id))) + 1}`
  );

const seconds = (us: number) => `${(us / 1_000_000).toFixed(2)} s`;

export const titleSpanProblem = (
  project: ProjectValue,
  startUs: number,
  endUs: number
): string | undefined => {
  const filmUs = filmLengthUs(project);

  if (filmUs < MIN_TITLE_US) {
    return `The film is ${seconds(filmUs)} long, and a title needs at least ${seconds(MIN_TITLE_US)} of film. Fix: add clips to the timeline first.`;
  }

  if (
    !Number.isInteger(startUs) ||
    !Number.isInteger(endUs) ||
    startUs < 0 ||
    endUs > filmUs ||
    endUs - startUs < MIN_TITLE_US
  ) {
    return `A title from ${startUs} to ${endUs} µs does not fit: it must lie inside the film (0 to ${filmUs} µs, ${seconds(filmUs)}) and last at least ${MIN_TITLE_US} µs. Fix: send whole microseconds of film time with 0 ≤ startUs, endUs ≤ ${filmUs} and endUs − startUs ≥ ${MIN_TITLE_US}; getProject's \`timeline\` gives the film's length.`;
  }

  return undefined;
};

export const titleTextProblem = (text: string): string | undefined =>
  text.trim() === "" || text.length > MAX_TITLE_CHARS
    ? `A title needs some text, at most ${MAX_TITLE_CHARS} characters (it got ${text.length}). Fix: send the words to show, with \\n between lines.`
    : undefined;

const animationProblem = (look: TitleLookInput): string | undefined => {
  const wrong = [look.inUs, look.outUs].find(
    (us) =>
      us !== undefined &&
      (!Number.isInteger(us) || us < 0 || us > MAX_TITLE_ANIMATION_US)
  );

  return wrong === undefined
    ? undefined
    : `A title's in or out animation lasts 0 to ${MAX_TITLE_ANIMATION_US} µs, not ${wrong}. Fix: send whole microseconds in that range, for example 600000.`;
};

const missingTitle = (project: ProjectValue, titleId: string) =>
  reject(
    project,
    `There is no title ${titleId} in project ${project.id}. Fix: call getProject and use an id from \`titles\`.`
  );

const replaceTitle = (
  project: ProjectValue,
  title: TitleValue
): ProjectValue => ({
  ...project,
  titles: project.titles.map((each) => (each.id === title.id ? title : each)),
});

export type TitleLookInput = {
  readonly [K in keyof TitleLook]?: TitleLook[K] | undefined;
};

const withLook = (title: TitleLook, look: TitleLookInput): TitleLook => ({
  font: look.font ?? title.font,
  inUs: look.inUs ?? title.inUs,
  layer: look.layer ?? title.layer,
  outUs: look.outUs ?? title.outUs,
  position: look.position ?? title.position,
  size: look.size ?? title.size,
  style: look.style ?? title.style,
});

export const addTitle = (
  project: ProjectValue,
  input: TitleLookInput & {
    readonly endUs: number;
    readonly startUs: number;
    readonly text: string;
  }
): EditResult => {
  const { endUs, startUs, text, ...look } = input;

  const problem =
    titleTextProblem(text) ??
    titleSpanProblem(project, startUs, endUs) ??
    animationProblem(look);

  if (problem !== undefined) {
    return reject(project, `The title was not added. ${problem}`);
  }

  const title: TitleValue = {
    ...withLook(DEFAULT_TITLE_LOOK, look),
    endUs: Micros.make(endUs),
    id: nextTitleId(project),
    startUs: Micros.make(startUs),
    text,
  };

  return Result.succeed({ ...project, titles: [...project.titles, title] });
};

export const updateTitle = (
  project: ProjectValue,
  input: TitleLookInput & {
    readonly text?: string | undefined;
    readonly titleId: TitleIdValue;
  }
): EditResult => {
  const { text, titleId, ...look } = input;
  const title = project.titles.find((each) => each.id === titleId);

  if (title === undefined) {
    return missingTitle(project, titleId);
  }

  const problem =
    (text === undefined ? undefined : titleTextProblem(text)) ??
    animationProblem(look);

  if (problem !== undefined) {
    return reject(project, `${titleId} was not changed. ${problem}`);
  }

  return Result.succeed(
    replaceTitle(project, {
      ...title,
      ...withLook(title, look),
      text: text ?? title.text,
    })
  );
};

export const moveTitle = (
  project: ProjectValue,
  input: {
    readonly endUs: number;
    readonly startUs: number;
    readonly titleId: TitleIdValue;
  }
): EditResult => {
  const title = project.titles.find((each) => each.id === input.titleId);

  if (title === undefined) {
    return missingTitle(project, input.titleId);
  }

  const problem = titleSpanProblem(project, input.startUs, input.endUs);

  if (problem !== undefined) {
    return reject(project, `${title.id} was not moved. ${problem}`);
  }

  return Result.succeed(
    replaceTitle(project, {
      ...title,
      endUs: Micros.make(input.endUs),
      startUs: Micros.make(input.startUs),
    })
  );
};

export const removeTitle = (
  project: ProjectValue,
  input: { readonly titleId: TitleIdValue }
): EditResult =>
  project.titles.some((title) => title.id === input.titleId)
    ? Result.succeed({
        ...project,
        titles: project.titles.filter((title) => title.id !== input.titleId),
      })
    : missingTitle(project, input.titleId);
