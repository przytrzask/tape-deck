import { Option, Schema } from "effect";

import { DEFAULT_STAMP_WALL_US } from "./datestamp.js";
import { Look } from "./look.js";
import type { LookValue } from "./look.js";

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

export const SegmentSchema = Schema.Struct({
  clipId: Schema.String,
  endUs: Schema.Finite,
  inUs: Schema.Finite,
  index: Schema.Int,
  look: Look,
  source: Schema.String,
  startUs: Schema.Finite,
  wallStartUs: Schema.Finite,
});

export const FilmPlanSchema = Schema.Struct({
  aspect: Aspect,
  durationUs: Schema.Finite,
  fps: Schema.Finite,
  framing: Framing,
  segments: Schema.Array(SegmentSchema),
}).annotate({
  description:
    "The film as the engine plays it: segments in film time, each with its look",
});

export interface PlanClip {
  readonly id: string;
  readonly inUs: number;
  readonly look: Option.Option<LookValue>;
  readonly outUs: number;
  readonly source: string;
}

export interface PlanInput {
  readonly aspect: AspectValue;
  readonly clips: readonly PlanClip[];
  readonly fps: number;
  readonly framing: FramingValue;
  readonly look: LookValue;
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
  readonly wallStartUs: number;
}

export interface FilmPlan {
  readonly aspect: AspectValue;
  readonly durationUs: number;
  readonly fps: number;
  readonly framing: FramingValue;
  readonly segments: readonly Segment[];
}

export interface ActiveSegment {
  readonly segment: Segment;
  readonly sourceUs: number;
}

const noMedia: ClipMedia = { wallStartUs: Option.none() };

export const planFilm = (
  input: PlanInput,
  media: (source: string) => ClipMedia = () => noMedia
): FilmPlan => {
  const segments: Segment[] = [];
  let startUs = 0;

  for (const clip of input.clips) {
    const lengthUs = Math.max(0, clip.outUs - clip.inUs);

    if (lengthUs > 0) {
      segments.push({
        clipId: clip.id,
        endUs: startUs + lengthUs,
        inUs: clip.inUs,
        index: segments.length,
        look: Option.getOrElse(clip.look, () => input.look),
        source: clip.source,
        startUs,
        wallStartUs: Option.getOrElse(
          media(clip.source).wallStartUs,
          () => DEFAULT_STAMP_WALL_US
        ),
      });
      startUs += lengthUs;
    }
  }

  return {
    aspect: input.aspect,
    durationUs: startUs,
    fps: input.fps,
    framing: input.framing,
    segments,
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

export const segmentsAt = (
  plan: FilmPlan,
  tUs: number
): readonly ActiveSegment[] => {
  const segment = plan.segments[segmentIndexAt(plan, tUs)];

  return segment === undefined
    ? []
    : [{ segment, sourceUs: segment.inUs + (tUs - segment.startUs) }];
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
