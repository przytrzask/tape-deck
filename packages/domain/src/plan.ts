import { Option, Schema } from "effect";

import { DEFAULT_STAMP_WALL_US } from "./datestamp.js";
import { Look } from "./look.js";
import type { LookValue } from "./look.js";
import { Title } from "./titles.js";
import type { TitleValue } from "./titles.js";

export const Framing = Schema.Literals(["fill", "fit"]).annotate({
  description:
    "How a clip that does not match the film's aspect is placed: `fill` crops it, `fit` adds bars",
});

export type FramingValue = typeof Framing.Type;

export const Aspect = Schema.Literals(["16:9", "4:3", "9:16"]).annotate({
  description:
    "The film's shape: `16:9` (wide), `4:3` (TV) or `9:16` (stories)",
});

export type AspectValue = typeof Aspect.Type;

export const ASPECT_RATIO: Readonly<Record<AspectValue, number>> = {
  "16:9": 16 / 9,
  "4:3": 4 / 3,
  "9:16": 9 / 16,
};

export interface FramingScale {
  readonly x: number;
  readonly y: number;
}

export const framingScale = (
  sourceAspect: number,
  filmAspect: number,
  framing: FramingValue
): FramingScale => {
  const ratio = sourceAspect / filmAspect;
  const wider = ratio > 1;

  if (framing === "fill") {
    return wider ? { x: 1 / ratio, y: 1 } : { x: 1, y: ratio };
  }

  return wider ? { x: 1, y: ratio } : { x: 1 / ratio, y: 1 };
};

export const Transition = Schema.Literals([
  "CUT",
  "FADE",
  "TRACKING_GLITCH",
  "STATIC",
]).annotate({
  description:
    "How one clip changes to the next: `CUT`, `FADE` (to black), `TRACKING_GLITCH` or `STATIC`",
});

export type TransitionValue = typeof Transition.Type;

export const TransitionIn = Schema.Struct({
  afterUs: Schema.Finite,
  beforeUs: Schema.Finite,
  kind: Transition,
}).annotate({
  description:
    "The transition at a segment's start: it runs from `beforeUs` before the cut to `afterUs` after it",
});

export type TransitionInValue = typeof TransitionIn.Type;

export const SegmentSchema = Schema.Struct({
  clipId: Schema.String,
  endUs: Schema.Finite,
  inUs: Schema.Finite,
  index: Schema.Int,
  look: Look,
  source: Schema.String,
  startUs: Schema.Finite,
  transitionIn: TransitionIn,
  wallStartUs: Schema.Finite,
});

export const FilmPlanSchema = Schema.Struct({
  aspect: Aspect,
  durationUs: Schema.Finite,
  fps: Schema.Finite,
  framing: Framing,
  segments: Schema.Array(SegmentSchema),
  titles: Schema.Array(Title),
}).annotate({
  description:
    "The film as the engine plays it: segments in film time, each with its look, and the titles over them",
});

export interface PlanClip {
  readonly id: string;
  readonly inUs: number;
  readonly look: Option.Option<LookValue>;
  readonly outUs: number;
  readonly source: string;
  readonly transitionToNext?: Option.Option<TransitionValue>;
}

export interface PlanInput {
  readonly aspect: AspectValue;
  readonly clips: readonly PlanClip[];
  readonly defaultTransition?: TransitionValue;
  readonly fps: number;
  readonly framing: FramingValue;
  readonly look: LookValue;
  readonly titles?: readonly TitleValue[];
}

export interface ClipMedia {
  readonly wallStartUs: Option.Option<number>;
}

export interface Segment {
  readonly clipId: string;
  readonly endUs: number;
  readonly inUs: number;
  readonly index: number;
  readonly look: LookValue;
  readonly source: string;
  readonly startUs: number;
  readonly transitionIn: TransitionInValue;
  readonly wallStartUs: number;
}

export interface FilmPlan {
  readonly aspect: AspectValue;
  readonly durationUs: number;
  readonly fps: number;
  readonly framing: FramingValue;
  readonly segments: readonly Segment[];
  readonly titles: readonly TitleValue[];
}

export interface ActiveSegment {
  readonly atUs: number;
  readonly segment: Segment;
  readonly sourceUs: number;
}

export interface TransitionMoment {
  readonly afterUs: number;
  readonly beforeUs: number;
  readonly cutUs: number;
  readonly from: Segment;
  readonly kind: TransitionValue;
  readonly progress: number;
  readonly to: Segment;
}

const noMedia: ClipMedia = { wallStartUs: Option.none() };

export const NO_TRANSITION: TransitionInValue = {
  afterUs: 0,
  beforeUs: 0,
  kind: "CUT",
};

export const FADE_SIDE_US = 500_000;

export const TRACKING_GLITCH_SIDE_US = 250_000;

export const STATIC_SIDE_FRAMES = 2;

export const transitionSides = (kind: TransitionValue, fps: number) => {
  if (kind === "FADE") {
    return { afterUs: FADE_SIDE_US, beforeUs: FADE_SIDE_US };
  }

  if (kind === "TRACKING_GLITCH") {
    return {
      afterUs: TRACKING_GLITCH_SIDE_US,
      beforeUs: TRACKING_GLITCH_SIDE_US,
    };
  }

  if (kind === "STATIC") {
    const side = Math.round(
      (STATIC_SIDE_FRAMES * 1_000_000) / Math.max(1, fps)
    );

    return { afterUs: side, beforeUs: side };
  }

  return { afterUs: 0, beforeUs: 0 };
};

const cutBetween = (
  kind: TransitionValue,
  fps: number,
  fromLengthUs: number,
  toLengthUs: number
): TransitionInValue => {
  const sides = transitionSides(kind, fps);
  const beforeUs = Math.min(sides.beforeUs, Math.floor(fromLengthUs / 2));
  const afterUs = Math.min(sides.afterUs, Math.floor(toLengthUs / 2));

  return kind === "CUT" || beforeUs + afterUs <= 0
    ? NO_TRANSITION
    : { afterUs, beforeUs, kind };
};

export const planFilm = (
  input: PlanInput,
  media: (source: string) => ClipMedia = () => noMedia
): FilmPlan => {
  const segments: Segment[] = [];
  const filmDefault = input.defaultTransition ?? "CUT";
  let startUs = 0;

  let previous: { readonly clip: PlanClip; readonly lengthUs: number } | null =
    null;

  for (const clip of input.clips) {
    const lengthUs = Math.max(0, clip.outUs - clip.inUs);

    if (lengthUs > 0) {
      const transitionIn =
        previous === null
          ? NO_TRANSITION
          : cutBetween(
              Option.getOrElse(
                previous.clip.transitionToNext ?? Option.none(),
                () => filmDefault
              ),
              input.fps,
              previous.lengthUs,
              lengthUs
            );

      segments.push({
        clipId: clip.id,
        endUs: startUs + lengthUs,
        inUs: clip.inUs,
        index: segments.length,
        look: Option.getOrElse(clip.look, () => input.look),
        source: clip.source,
        startUs,
        transitionIn,
        wallStartUs: Option.getOrElse(
          media(clip.source).wallStartUs,
          () => DEFAULT_STAMP_WALL_US
        ),
      });
      startUs += lengthUs;
      previous = { clip, lengthUs };
    }
  }

  return {
    aspect: input.aspect,
    durationUs: startUs,
    fps: input.fps,
    framing: input.framing,
    segments,
    titles: input.titles ?? [],
  };
};

const segmentIndexAt = (plan: FilmPlan, tUs: number) => {
  let low = 0;
  let high = plan.segments.length - 1;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const segment = plan.segments[middle];

    if (segment === undefined) {
      return -1;
    }

    if (tUs < segment.startUs) {
      high = middle - 1;
    } else if (tUs >= segment.endUs) {
      low = middle + 1;
    } else {
      return middle;
    }
  }

  return -1;
};

const live = (segment: Segment, tUs: number): ActiveSegment => ({
  atUs: tUs,
  segment,
  sourceUs: segment.inUs + (tUs - segment.startUs),
});

const held = (segment: Segment, atUs: number): ActiveSegment => ({
  atUs,
  segment,
  sourceUs: segment.inUs + (atUs - segment.startUs),
});

const momentOf = (
  from: Segment,
  to: Segment,
  tUs: number
): TransitionMoment | undefined => {
  const { afterUs, beforeUs, kind } = to.transitionIn;
  const cutUs = to.startUs;

  if (kind === "CUT" || tUs < cutUs - beforeUs || tUs >= cutUs + afterUs) {
    return undefined;
  }

  return {
    afterUs,
    beforeUs,
    cutUs,
    from,
    kind,
    progress: (tUs - (cutUs - beforeUs)) / Math.max(1, beforeUs + afterUs),
    to,
  };
};

export const transitionAt = (
  plan: FilmPlan,
  tUs: number
): TransitionMoment | undefined => {
  const index = segmentIndexAt(plan, tUs);
  const segment = plan.segments[index];

  if (segment === undefined) {
    return undefined;
  }

  const before = plan.segments[index - 1];
  const after = plan.segments[index + 1];

  return (
    (before === undefined ? undefined : momentOf(before, segment, tUs)) ??
    (after === undefined ? undefined : momentOf(segment, after, tUs))
  );
};

export const segmentsAt = (
  plan: FilmPlan,
  tUs: number
): readonly ActiveSegment[] => {
  const segment = plan.segments[segmentIndexAt(plan, tUs)];

  if (segment === undefined) {
    return [];
  }

  const transition = transitionAt(plan, tUs);

  if (transition === undefined) {
    return [live(segment, tUs)];
  }

  const partner =
    transition.to === segment
      ? held(transition.from, transition.from.endUs - 1)
      : held(transition.to, transition.to.startUs);

  return [live(segment, tUs), partner];
};

export const frameIndexAt = (fps: number, tUs: number) =>
  Math.floor((tUs * fps) / 1_000_000);

export const frameTimeUs = (fps: number, frame: number) => {
  const exact = frame * 1_000_000;
  const rounded = Math.ceil(exact / fps);

  return (rounded - 1) * fps >= exact ? rounded - 1 : rounded;
};

export const overlayTimeUs = (segment: Segment, tUs: number, speed: number) =>
  Math.floor((tUs - segment.startUs) * speed);
