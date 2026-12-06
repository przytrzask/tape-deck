import {
  DEFAULT_TITLE_LOOK,
  DEFAULT_TITLE_TEXT,
  DEFAULT_TITLE_US,
  MIN_TITLE_US,
  filmLengthUs,
  frameTimeUs,
  nextTitleId,
  titleTextProblem,
} from "@tape-deck/domain";
import type { ProjectValue, TitleIdValue, TitleValue } from "@tape-deck/domain";
import { Result } from "effect";

import { Edits, tryEdit } from "../client/edit.js";
import type { EditValue } from "../client/edit.js";
import type { TitleDragValue } from "./editor-state.js";
import { clipStarts } from "./timeline-model.js";

export const SNAP_PX = 8;

export interface AddedTitle {
  readonly edit: EditValue;
  readonly titleId: TitleIdValue;
}

export const addTitleAtPlayhead = (
  project: ProjectValue,
  playheadUs: number
): Result.Result<AddedTitle, string> => {
  const filmUs = filmLengthUs(project);

  if (filmUs < MIN_TITLE_US) {
    return Result.fail("T · ADD CLIPS BEFORE A TITLE");
  }

  const lengthUs = Math.min(DEFAULT_TITLE_US, filmUs);

  const startUs = Math.round(
    Math.max(0, Math.min(playheadUs, filmUs - lengthUs))
  );

  const edit = Edits.AddTitle.make({
    ...DEFAULT_TITLE_LOOK,
    endUs: startUs + lengthUs,
    startUs,
    text: DEFAULT_TITLE_TEXT,
  });

  return Result.match(tryEdit(project, edit), {
    onFailure: (failure) => Result.fail(failure.message),
    onSuccess: () => Result.succeed({ edit, titleId: nextTitleId(project) }),
  });
};

export const snapPoints = (
  project: ProjectValue,
  playheadUs: number,
  moving: TitleIdValue
): readonly number[] => {
  const { durationUs, starts } = clipStarts(project);

  return [
    0,
    durationUs,
    playheadUs,
    ...starts.values(),
    ...project.titles.flatMap((title) =>
      title.id === moving ? [] : [title.startUs, title.endUs]
    ),
  ];
};

const nearest = (
  points: readonly number[],
  atUs: number,
  withinUs: number
): number | undefined => {
  let best: number | undefined;

  for (const point of points) {
    const gap = Math.abs(point - atUs);

    if (
      gap <= withinUs &&
      (best === undefined || gap < Math.abs(best - atUs))
    ) {
      best = point;
    }
  }

  return best;
};

const onFrame = (us: number, fps: number) =>
  frameTimeUs(fps, Math.round((us * fps) / 1_000_000));

export const titleSpanAfterDrag = (
  project: ProjectValue,
  title: TitleValue,
  drag: TitleDragValue,
  x: number,
  playheadUs: number
) => {
  const filmUs = filmLengthUs(project);
  const lengthUs = title.endUs - title.startUs;
  const deltaUs = (x - drag.startX) * drag.usPerPx;
  const withinUs = SNAP_PX * drag.usPerPx;
  const points = snapPoints(project, playheadUs, title.id);
  const { fps } = project.settings;

  if (drag.part === "body") {
    const wanted = title.startUs + deltaUs;
    const toStart = nearest(points, wanted, withinUs);
    const toEnd = nearest(points, wanted + lengthUs, withinUs);

    const byStart = toStart === undefined ? undefined : toStart - wanted;
    const byEnd = toEnd === undefined ? undefined : toEnd - lengthUs - wanted;

    const shift =
      byStart !== undefined &&
      (byEnd === undefined || Math.abs(byStart) <= Math.abs(byEnd))
        ? byStart
        : byEnd;

    const snapped = shift === undefined ? onFrame(wanted, fps) : wanted + shift;

    const startUs = Math.round(
      Math.max(0, Math.min(filmUs - lengthUs, snapped))
    );

    return { endUs: startUs + lengthUs, startUs };
  }

  if (drag.part === "in") {
    const wanted = title.startUs + deltaUs;
    const snapped = nearest(points, wanted, withinUs) ?? onFrame(wanted, fps);

    return {
      endUs: title.endUs,
      startUs: Math.round(
        Math.max(0, Math.min(title.endUs - MIN_TITLE_US, snapped))
      ),
    };
  }

  const wanted = title.endUs + deltaUs;
  const snapped = nearest(points, wanted, withinUs) ?? onFrame(wanted, fps);

  return {
    endUs: Math.round(
      Math.min(filmUs, Math.max(title.startUs + MIN_TITLE_US, snapped))
    ),
    startUs: title.startUs,
  };
};

export const titleDragEdit = (
  project: ProjectValue,
  drag: TitleDragValue,
  x: number,
  playheadUs: number
): EditValue | undefined => {
  const title = project.titles.find((each) => each.id === drag.titleId);

  if (title === undefined) {
    return undefined;
  }

  const span = titleSpanAfterDrag(project, title, drag, x, playheadUs);

  return span.startUs === title.startUs && span.endUs === title.endUs
    ? undefined
    : Edits.MoveTitle.make({ ...span, titleId: title.id });
};

export const titleTextEdit = (
  project: ProjectValue,
  titleId: TitleIdValue,
  text: string
): EditValue | undefined => {
  const title = project.titles.find((each) => each.id === titleId);

  return title === undefined ||
    title.text === text ||
    titleTextProblem(text) !== undefined
    ? undefined
    : Edits.UpdateTitle.make({ text, titleId });
};

export const titleLabel = (title: TitleValue) => {
  const [first = "", ...rest] = title.text.split("\n");

  return rest.length === 0 ? first : `${first} / ${rest.join(" / ")}`;
};
