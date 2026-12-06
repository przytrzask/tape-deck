import type {
  LookStep,
  TitleLayerValue,
  TitleStyleValue,
} from "@tape-deck/domain";

export const TITLE_PROGRESS = [0.3, 0.7, 1] as const;

export const TITLE_FIXTURE = {
  endUs: 2_700_000,
  inUs: 1_000_000,
  outUs: 600_000,
  startUs: 500_000,
  text: "LAAX 2026\nSNOW DAYS",
} as const;

export interface TitleCase {
  readonly font: "CAMCORDER" | "SANS";
  readonly id: string;
  readonly label: string;
  readonly layer: TitleLayerValue;
  readonly steps: readonly LookStep[];
  readonly style: TitleStyleValue;
}

const STYLES: readonly TitleStyleValue[] = [
  "TYPEWRITER",
  "LETTER",
  "WORD",
  "LINE",
  "FLICKER",
];

const TAPE: readonly LookStep[] = [
  { effectId: "vhs-tape" },
  { effectId: "camcorder" },
];

export const TITLE_CASES: readonly TitleCase[] = [
  ...STYLES.map((style): TitleCase => ({
    font: style === "LINE" || style === "WORD" ? "SANS" : "CAMCORDER",
    id: `title-${style.toLowerCase()}`,
    label: `TITLE ${style} · OVER`,
    layer: "OVER",
    steps: [],
    style,
  })),
  {
    font: "CAMCORDER",
    id: "title-under-tape",
    label: "TITLE UNDER · VHS TAPE + CAMCORDER work on the text",
    layer: "UNDER",
    steps: TAPE,
    style: "TYPEWRITER",
  },
  {
    font: "CAMCORDER",
    id: "title-over-tape",
    label: "TITLE OVER · clean on top of VHS TAPE + CAMCORDER",
    layer: "OVER",
    steps: TAPE,
    style: "TYPEWRITER",
  },
];

export const titleTimeUs = (progress: number) =>
  Math.round(TITLE_FIXTURE.startUs + progress * TITLE_FIXTURE.inUs) +
  (progress >= 1 ? 300_000 : 0);

export const titleFile = (caseId: string, progress: number) =>
  `${caseId}-p${String(Math.round(progress * 100)).padStart(3, "0")}.png`;
