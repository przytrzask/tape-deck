import { titleMomentAt } from "@tape-deck/domain";
import type {
  TitleFontValue,
  TitleLayerValue,
  TitleSizeValue,
  TitleValue,
} from "@tape-deck/domain";

import { EngineFailed } from "../errors.js";
import { typefaceCss } from "./fonts.js";
import { revealTitle } from "./reveal.js";
import type { TextUnits } from "./reveal.js";

type Context2D = OffscreenCanvasRenderingContext2D;

export const TITLE_SIZES: Readonly<
  Record<TitleFontValue, Readonly<Record<TitleSizeValue, number>>>
> = {
  CAMCORDER: { L: 0.24, M: 0.16, S: 0.1 },
  SANS: { L: 0.16, M: 0.11, S: 0.07 },
};

const TRACKING: Readonly<Record<TitleFontValue, number>> = {
  CAMCORDER: 0.06,
  SANS: 0.01,
};

const LINE_HEIGHT: Readonly<Record<TitleFontValue, number>> = {
  CAMCORDER: 0.95,
  SANS: 1.15,
};

const SAFE_WIDTH = 0.88;

const SAFE_EDGE = 0.1;

export const TITLE_WHITE = "#fffdf5";

interface Glyph {
  readonly char: string;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

interface Layout {
  readonly cursor: { readonly height: number; readonly width: number };
  readonly font: string;
  readonly glyphs: readonly Glyph[];
  readonly lineHeight: number;
  readonly lineStarts: readonly number[];
  readonly px: number;
  readonly tracking: number;
  readonly units: TextUnits;
}

const MAX_LAYOUTS = 64;

const SEGMENTER = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const graphemes = (text: string) =>
  Array.from(SEGMENTER.segment(text), (part) => part.segment);

const lineWidth = (context: Context2D, line: string, tracking: number) => {
  const chars = graphemes(line);

  return (
    context.measureText(line).width + tracking * Math.max(0, chars.length - 1)
  );
};

const unitsOf = (lines: readonly string[]): TextUnits => {
  const lineOf: number[] = [];
  const wordOf: number[] = [];
  let words = 0;
  let inWord = false;

  for (const [index, line] of lines.entries()) {
    inWord = false;

    for (const char of graphemes(line)) {
      const space = /\s/u.test(char);

      if (!space && !inWord) {
        words += 1;
      }

      inWord = !space;
      lineOf.push(index);
      wordOf.push(Math.max(0, words - 1));
    }
  }

  return { lineOf, lines: lines.length, wordOf, words: Math.max(1, words) };
};

const blockTop = (title: TitleValue, height: number, blockHeight: number) => {
  if (title.position === "TOP") {
    return height * SAFE_EDGE;
  }

  if (title.position === "BOTTOM") {
    return height * (1 - SAFE_EDGE) - blockHeight;
  }

  return (height - blockHeight) / 2;
};

const layoutOf = (
  context: Context2D,
  title: TitleValue,
  width: number,
  height: number
): Layout => {
  const lines = title.text.normalize("NFC").split("\n");
  let px = height * TITLE_SIZES[title.font][title.size];
  let tracking = px * TRACKING[title.font];
  context.font = typefaceCss(title.font, px);

  const widest = Math.max(
    1,
    ...lines.map((line) => lineWidth(context, line, tracking))
  );

  if (widest > width * SAFE_WIDTH) {
    px *= (width * SAFE_WIDTH) / widest;
    tracking = px * TRACKING[title.font];
    context.font = typefaceCss(title.font, px);
  }

  const lineHeight = px * LINE_HEIGHT[title.font];
  const top = blockTop(title, height, lineHeight * lines.length);
  const glyphs: Glyph[] = [];
  const lineStarts: number[] = [];

  for (const [index, line] of lines.entries()) {
    const left = (width - lineWidth(context, line, tracking)) / 2;
    const y = top + (index + 0.5) * lineHeight;
    const chars = graphemes(line);
    lineStarts.push(left);

    for (const [at, char] of chars.entries()) {
      glyphs.push({
        char,
        width: context.measureText(char).width,
        x:
          left +
          context.measureText(chars.slice(0, at).join("")).width +
          at * tracking,
        y,
      });
    }
  }

  return {
    cursor: {
      height: px * (title.font === "CAMCORDER" ? 0.7 : 0.78),
      width: context.measureText("0").width * 0.9,
    },
    font: context.font,
    glyphs,
    lineHeight,
    lineStarts,
    px,
    tracking,
    units: unitsOf(lines),
  };
};

const seedOf = (title: TitleValue) => Number(title.id.slice(6)) || 1;

const SHADOWS = [
  { alpha: 0.6, blur: 0.04, dx: 0, dy: 0.006 },
  { alpha: 0.55, blur: 0.012, dx: 0, dy: 0 },
  { alpha: 0.9, blur: 0, dx: 0.005, dy: 0.006 },
] as const;

const contextOf = (
  canvas: OffscreenCanvas,
  size: { readonly height: number; readonly width: number }
) => {
  if (canvas.width !== size.width || canvas.height !== size.height) {
    canvas.width = size.width;
    canvas.height = size.height;
  }

  const context = canvas.getContext("2d");

  if (context === null) {
    throw new EngineFailed({
      log: 'getContext("2d") returned null',
      message:
        "The Tape Deck engine could not draw titles. This browser gave no 2D canvas context. Fix: use a Chromium-based browser with hardware acceleration on.",
      pass: "titles",
      reason: "no-2d",
    });
  }

  return context;
};

export class TitleArtist {
  readonly #layer: OffscreenCanvas;
  readonly #layouts = new Map<string, Layout>();
  readonly #mask: OffscreenCanvas;

  constructor() {
    this.#layer = new OffscreenCanvas(2, 2);
    this.#mask = new OffscreenCanvas(2, 2);
  }

  get canvas() {
    return this.#layer;
  }

  draw(
    titles: readonly TitleValue[],
    layer: TitleLayerValue,
    tUs: number,
    size: { readonly height: number; readonly width: number }
  ): boolean {
    const showing = titles.flatMap((title) => {
      const moment =
        title.layer === layer ? titleMomentAt(title, tUs) : undefined;

      return moment === undefined ? [] : [{ moment, title }];
    });

    if (showing.length === 0) {
      return false;
    }

    const mask = contextOf(this.#mask, size);
    const out = contextOf(this.#layer, size);

    mask.clearRect(0, 0, size.width, size.height);
    mask.fillStyle = TITLE_WHITE;
    mask.textAlign = "left";
    mask.textBaseline = "middle";

    for (const { moment, title } of showing) {
      const layout = this.#layout(mask, title, size);

      const reveal = revealTitle(
        title.style,
        moment,
        tUs,
        seedOf(title),
        layout.units
      );

      const shiftX = reveal.shiftX * size.width;
      mask.font = layout.font;

      for (const [index, glyph] of layout.glyphs.entries()) {
        const state = reveal.glyphs[index];

        if (
          state !== undefined &&
          state.alpha > 0 &&
          glyph.char.trim() !== ""
        ) {
          mask.save();
          mask.globalAlpha = state.alpha;
          mask.translate(
            glyph.x + glyph.width / 2 + shiftX,
            glyph.y + state.lift * layout.lineHeight
          );
          mask.scale(state.scale, state.scale);
          mask.fillText(glyph.char, -glyph.width / 2, 0);
          mask.restore();
        }
      }

      if (reveal.cursorAfter !== undefined) {
        const before = layout.glyphs[reveal.cursorAfter - 1];
        const [first] = layout.glyphs;

        const x =
          before === undefined
            ? (layout.lineStarts[0] ?? 0)
            : before.x + before.width + layout.tracking;

        const y = before?.y ?? first?.y ?? size.height / 2;

        mask.globalAlpha = 1;
        mask.fillRect(
          x + shiftX,
          y - layout.cursor.height / 2,
          layout.cursor.width,
          layout.cursor.height
        );
      }
    }

    out.clearRect(0, 0, size.width, size.height);
    const away = size.width * 2;

    for (const shadow of SHADOWS) {
      out.save();
      out.shadowColor = `rgba(0, 0, 0, ${shadow.alpha})`;
      out.shadowBlur = shadow.blur * size.height;
      out.shadowOffsetX = away + shadow.dx * size.height;
      out.shadowOffsetY = shadow.dy * size.height;
      out.drawImage(this.#mask, -away, 0);
      out.restore();
    }

    out.drawImage(this.#mask, 0, 0);

    return true;
  }

  #layout(
    context: Context2D,
    title: TitleValue,
    size: { readonly height: number; readonly width: number }
  ) {
    const key = [
      title.font,
      title.size,
      title.position,
      size.width,
      size.height,
      title.text,
    ].join("|");

    const cached = this.#layouts.get(key);

    if (cached !== undefined) {
      return cached;
    }

    const made = layoutOf(context, title, size.width, size.height);

    if (this.#layouts.size >= MAX_LAYOUTS) {
      const [oldest] = this.#layouts.keys();

      if (oldest !== undefined) {
        this.#layouts.delete(oldest);
      }
    }

    this.#layouts.set(key, made);

    return made;
  }
}
