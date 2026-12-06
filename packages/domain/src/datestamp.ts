import { DateTime } from "effect";

const MONTHS = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "DEC",
] as const;

export const DEFAULT_STAMP_WALL_US = 774_367_500_000_000;

export interface StampText {
  readonly bottom: readonly string[];
  readonly top: readonly string[];
}

const two = (value: number) => String(value).padStart(2, "0");

export const stampText = (wallUs: number, style: number): StampText => {
  const parts = DateTime.toPartsUtc(
    DateTime.makeUnsafe(Math.floor(wallUs / 1000))
  );

  const hour12 = parts.hour % 12 || 12;
  const half = parts.hour < 12 ? "AM" : "PM";
  const time = `${half} ${hour12}:${two(parts.minute)}:${two(parts.second)}`;
  const date = `${MONTHS[parts.month - 1] ?? "JAN"}. ${parts.day} ${parts.year}`;
  const play = style === 2 || style === 3 ? ["PLAY ▶"] : [];

  if (style === 0) {
    return { bottom: [time, date], top: play };
  }

  return { bottom: style === 1 || style === 3 ? [date] : [], top: play };
};
