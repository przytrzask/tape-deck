import { stampText } from "@tape-deck/domain";

const STAMP_COLOURS = ["#f4f4f4", "#ffb21e", "#7dff8a"] as const;

export type StampContext =
  | CanvasRenderingContext2D
  | OffscreenCanvasRenderingContext2D;

export const drawStamp = (
  context: StampContext,
  wallUs: number,
  params: Readonly<Record<string, number>>
) => {
  const { height, width } = context.canvas;
  context.clearRect(0, 0, width, height);
  const size = Math.round(Math.min(width, height) * 0.062 * (params.size ?? 1));
  const text = stampText(wallUs, params.style ?? 0);
  const left = width * 0.07;
  const margin = height * 0.09;
  context.font = `bold ${size}px "Courier New", ui-monospace, monospace`;
  context.fillStyle = STAMP_COLOURS[params.color ?? 0] ?? STAMP_COLOURS[0];
  context.textBaseline = "alphabetic";

  for (const line of text.top) {
    context.fillText(line, left, margin + size);
  }

  for (const [index, line] of text.bottom.entries()) {
    const fromBottom = text.bottom.length - 1 - index;
    context.fillText(line, left, height - margin - fromBottom * size * 1.15);
  }
};
