import type { LookStep, TransitionValue } from "@tape-deck/domain";

export const TRANSITION_PROGRESS = [0.25, 0.5, 0.75] as const;

export const TRANSITION_FIXTURE = {
  cutFrame: 60,
  secondInFrame: 30,
} as const;

export interface TransitionCase {
  readonly id: string;
  readonly label: string;
  readonly secondSteps?: readonly LookStep[];
  readonly steps: readonly LookStep[];
  readonly transition: Exclude<TransitionValue, "CUT">;
}

export const TRANSITION_CASES: readonly TransitionCase[] = [
  {
    id: "transition-fade",
    label: "FADE TO BLACK",
    steps: [],
    transition: "FADE",
  },
  {
    id: "transition-tracking-glitch",
    label: "TRACKING GLITCH",
    steps: [],
    transition: "TRACKING_GLITCH",
  },
  { id: "transition-static", label: "STATIC", steps: [], transition: "STATIC" },
  {
    id: "transition-tracking-glitch-looks",
    label: "TRACKING GLITCH · CAMCORDER into its own CRT look",
    secondSteps: [{ effectId: "crt" }],
    steps: [{ effectId: "camcorder" }],
    transition: "TRACKING_GLITCH",
  },
];

export const transitionFile = (caseId: string, progress: number) =>
  `${caseId}-p${String(Math.round(progress * 100)).padStart(3, "0")}.png`;
