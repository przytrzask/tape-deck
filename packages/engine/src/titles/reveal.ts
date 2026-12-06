import type { TitleMoment, TitleStyleValue } from "@tape-deck/domain";

export interface GlyphState {
  readonly alpha: number;
  readonly lift: number;
  readonly scale: number;
}

export interface Reveal {
  readonly cursorAfter: number | undefined;
  readonly glyphs: readonly GlyphState[];
  readonly shiftX: number;
}

export interface TextUnits {
  readonly lineOf: readonly number[];
  readonly lines: number;
  readonly wordOf: readonly number[];
  readonly words: number;
}

export const FLICKER_STEP_US = 41_667;

export const CURSOR_BLINK_US = 530_000;

const HIDDEN: GlyphState = { alpha: 0, lift: 0, scale: 1 };

const SHOWN: GlyphState = { alpha: 1, lift: 0, scale: 1 };

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

const easeOut = (value: number) => 1 - (1 - clamp01(value)) ** 3;

const UNIT = 1_000_000_007;

const scramble = (value: number, by: number, shift: number) =>
  Math.imul(value + Math.trunc(value / shift), by);

export const hashUnit = (seed: number, step: number) => {
  const start = Math.imul(seed + 0x9e_37_79_b9, 0x85_eb_ca_6b) + step;

  const mixed = scramble(
    scramble(scramble(start, 0xc2_b2_ae_35, 65_536), 0x2c_1b_3c_6d, 32_768),
    0x29_7a_2d_39,
    4096
  );

  return (((mixed % UNIT) + UNIT) % UNIT) / UNIT;
};

const staggered = (
  reveal: number,
  index: number,
  count: number,
  span: number
) => {
  if (count <= 1) {
    return clamp01(reveal);
  }

  const slot = (1 - span) / (count - 1);

  return clamp01((reveal - index * slot) / span);
};

const typewriter = (moment: TitleMoment, count: number): Reveal => {
  const shown =
    moment.phase === "hold" ? count : Math.floor(moment.reveal * count);

  const blinkOn = Math.floor(moment.elapsedUs / CURSOR_BLINK_US) % 2 === 0;

  return {
    cursorAfter: moment.phase !== "hold" || blinkOn ? shown : undefined,
    glyphs: Array.from({ length: count }, (_, index) =>
      index < shown ? SHOWN : HIDDEN
    ),
    shiftX: 0,
  };
};

const letter = (moment: TitleMoment, count: number): Reveal => ({
  cursorAfter: undefined,
  glyphs: Array.from({ length: count }, (_, index) => {
    const local = easeOut(staggered(moment.reveal, index, count, 0.35));

    return { alpha: local, lift: 0, scale: 1 + 0.6 * (1 - local) };
  }),
  shiftX: 0,
});

const word = (moment: TitleMoment, units: TextUnits): Reveal => ({
  cursorAfter: undefined,
  glyphs: units.wordOf.map((index) => {
    const local = easeOut((moment.reveal * units.words - index) / 0.6);

    return { alpha: local, lift: 0.12 * (1 - local), scale: 1 };
  }),
  shiftX: 0,
});

const line = (moment: TitleMoment, units: TextUnits): Reveal => ({
  cursorAfter: undefined,
  glyphs: units.lineOf.map((index) => {
    const local = easeOut(staggered(moment.reveal, index, units.lines, 0.6));

    return { alpha: local, lift: 0.6 * (1 - local), scale: 1 };
  }),
  shiftX: 0,
});

const flicker = (
  moment: TitleMoment,
  tUs: number,
  seed: number,
  count: number
): Reveal => {
  if (moment.phase === "hold") {
    return {
      cursorAfter: undefined,
      glyphs: Array.from({ length: count }, () => SHOWN),
      shiftX: 0,
    };
  }

  const step = Math.floor(tUs / FLICKER_STEP_US);
  const settled = moment.reveal ** 0.7;
  const on = hashUnit(seed, step) < 0.12 + 0.88 * settled;
  const level = 0.55 + 0.45 * hashUnit(seed + 101, step);
  const alpha = on ? Math.max(level, settled) : 0;
  const glyph = { alpha, lift: 0, scale: 1 };

  return {
    cursorAfter: undefined,
    glyphs: Array.from({ length: count }, () => glyph),
    shiftX: (hashUnit(seed + 202, step) - 0.5) * 0.04 * (1 - settled),
  };
};

const STYLES: Readonly<
  Record<
    TitleStyleValue,
    (moment: TitleMoment, tUs: number, seed: number, units: TextUnits) => Reveal
  >
> = {
  FLICKER: (moment, tUs, seed, units) =>
    flicker(moment, tUs, seed, units.lineOf.length),
  LETTER: (moment, _tUs, _seed, units) => letter(moment, units.lineOf.length),
  LINE: (moment, _tUs, _seed, units) => line(moment, units),
  TYPEWRITER: (moment, _tUs, _seed, units) =>
    typewriter(moment, units.lineOf.length),
  WORD: (moment, _tUs, _seed, units) => word(moment, units),
};

export const revealTitle = (
  style: TitleStyleValue,
  moment: TitleMoment,
  tUs: number,
  seed: number,
  units: TextUnits
): Reveal => STYLES[style](moment, tUs, seed, units);
