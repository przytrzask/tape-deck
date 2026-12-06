import { Schema } from "effect";

import { Micros } from "./ids.js";

export const MIN_TITLE_US = 500_000;

export const DEFAULT_TITLE_US = 3_000_000;

export const DEFAULT_TITLE_ANIMATION_US = 600_000;

export const MAX_TITLE_ANIMATION_US = 5_000_000;

export const MAX_TITLE_CHARS = 200;

export const DEFAULT_TITLE_TEXT = "TITLE";

export const TitleId = Schema.String.check(
  Schema.isPattern(/^title-[1-9]\d*$/u)
)
  .pipe(Schema.brand("TitleId"))
  .annotate({
    description:
      "One title on the film's TITLES lane, for example `title-2`. addTitle gives each new title the next free number",
  });

export type TitleIdValue = typeof TitleId.Type;

export const TitleText = Schema.String.check(
  Schema.isMaxLength(MAX_TITLE_CHARS),
  Schema.isPattern(/\S/u)
).annotate({
  description: `The title's words, at most ${MAX_TITLE_CHARS} characters; \`\\n\` starts a new line, for example \`LAAX\\n2026\``,
});

export const TitlePosition = Schema.Literals([
  "TOP",
  "CENTRE",
  "BOTTOM",
]).annotate({
  description:
    "Where the title sits in the frame, centred across it: `TOP`, `CENTRE` or `BOTTOM`",
});

export type TitlePositionValue = typeof TitlePosition.Type;

export const TitleStyle = Schema.Literals([
  "TYPEWRITER",
  "LETTER",
  "WORD",
  "LINE",
  "FLICKER",
]).annotate({
  description:
    "How the title comes in, and goes out the same way in reverse: `TYPEWRITER` (characters typed one by one behind a block cursor), `LETTER` (characters fade and shrink in one after another), `WORD` (one word at a time), `LINE` (lines slide up and fade in one after another) or `FLICKER` (flickers and jitters like a bad tape, then holds)",
});

export type TitleStyleValue = typeof TitleStyle.Type;

export const TitleFont = Schema.Literals(["CAMCORDER", "SANS"]).annotate({
  description:
    "The typeface: `CAMCORDER` (VT323, a pixel font like a camcorder's on-screen text) or `SANS` (Inter Extra Bold)",
});

export type TitleFontValue = typeof TitleFont.Type;

export const TitleSize = Schema.Literals(["S", "M", "L"]).annotate({
  description:
    "The text size relative to the frame: `S`, `M` or `L` (capitals about 6, 9 and 13 % of the frame height). A line too wide for the frame is shrunk to fit",
});

export type TitleSizeValue = typeof TitleSize.Type;

export const TitleLayer = Schema.Literals(["UNDER", "OVER"]).annotate({
  description:
    "`UNDER` draws the title into the footage before the look, so the tape effects (noise, bleed, tracking) work on it like on something filmed; `OVER` draws it on top of the finished picture, clean",
});

export type TitleLayerValue = typeof TitleLayer.Type;

export const TitleAnimationUs = Micros.check(
  Schema.isLessThanOrEqualTo(MAX_TITLE_ANIMATION_US)
).annotate({
  description: `How long the title takes to come in or go out, in microseconds (0 to ${MAX_TITLE_ANIMATION_US}). A title too short for both is shared between them`,
});

export const Title = Schema.Struct({
  endUs: Micros.annotate({
    description: "Where the title ends, in film time (microseconds)",
  }),
  font: TitleFont,
  id: TitleId,
  inUs: TitleAnimationUs,
  layer: TitleLayer,
  outUs: TitleAnimationUs,
  position: TitlePosition,
  size: TitleSize,
  startUs: Micros.annotate({
    description: "Where the title starts, in film time (microseconds)",
  }),
  style: TitleStyle,
  text: TitleText,
}).annotate({
  description:
    "One title: white text with a soft shadow, shown from `startUs` to `endUs` of film time whatever clips play under it. Titles may overlap clips and each other; a later title is drawn on top",
});

export type TitleValue = typeof Title.Type;

export type TitleLook = Pick<
  TitleValue,
  "font" | "inUs" | "layer" | "outUs" | "position" | "size" | "style"
>;

export const DEFAULT_TITLE_LOOK: TitleLook = {
  font: "CAMCORDER",
  inUs: Micros.make(DEFAULT_TITLE_ANIMATION_US),
  layer: "UNDER",
  outUs: Micros.make(DEFAULT_TITLE_ANIMATION_US),
  position: "CENTRE",
  size: "M",
  style: "FLICKER",
};

export interface TitleMoment {
  readonly elapsedUs: number;
  readonly phase: "in" | "hold" | "out";
  readonly reveal: number;
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

export const titleAnimationSpans = (title: TitleValue) => {
  const lengthUs = Math.max(0, title.endUs - title.startUs);
  const wanted = title.inUs + title.outUs;
  const share = wanted > lengthUs && wanted > 0 ? lengthUs / wanted : 1;

  return {
    inUs: Math.floor(title.inUs * share),
    outUs: Math.floor(title.outUs * share),
  };
};

export const titleMomentAt = (
  title: TitleValue,
  tUs: number
): TitleMoment | undefined => {
  if (!(tUs >= title.startUs && tUs < title.endUs)) {
    return undefined;
  }

  const spans = titleAnimationSpans(title);
  const elapsedUs = tUs - title.startUs;
  const leftUs = title.endUs - tUs;
  const comingIn = spans.inUs > 0 ? elapsedUs / spans.inUs : 1;
  const goingOut = spans.outUs > 0 ? leftUs / spans.outUs : 1;

  if (comingIn < 1 && comingIn <= goingOut) {
    return { elapsedUs, phase: "in", reveal: clamp01(comingIn) };
  }

  if (goingOut < 1) {
    return { elapsedUs, phase: "out", reveal: clamp01(goingOut) };
  }

  return { elapsedUs, phase: "hold", reveal: 1 };
};

export const titlesAt = (
  titles: readonly TitleValue[],
  tUs: number,
  filmUs: number
) =>
  tUs < filmUs
    ? titles.filter((title) => titleMomentAt(title, tUs) !== undefined)
    : [];
