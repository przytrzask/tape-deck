import { Schema } from "effect";

export const EFFECT_IDS = [
  "vhs-tape",
  "tracking",
  "line-jitter",
  "head-switch",
  "ghost",
  "scan-processor",
  "dither",
  "crt",
  "camcorder",
  "datestamp",
  "overlay",
  "static",
  "hook",
  "h-hold",
  "digital-glitch",
  "bare-raster",
  "degauss",
  "switch-on",
  "lens-finish",
  "rgb-split",
  "light-leak",
] as const;

export const EffectId = Schema.Literals(EFFECT_IDS).annotate({
  description:
    "One effect of the rack, for example `vhs-tape` or `overlay` (OVERLAY LAYER)",
});

export type EffectIdValue = typeof EffectId.Type;

export const BLEND_MODES = [
  "SCREEN",
  "ADD",
  "OVERLAY",
  "HARD LIGHT",
  "SOFT LIGHT",
  "MULTIPLY",
  "NORMAL",
  "LIGHTEN",
] as const;

export const BlendMode = Schema.Literals(BLEND_MODES).annotate({
  description:
    "How an OVERLAY LAYER mixes with the picture under it. NORMAL uses the video's own transparency; LIGHTEN keeps the lighter of the two",
});

export type BlendModeValue = typeof BlendMode.Type;

export const blendIndex = (mode: BlendModeValue) => BLEND_MODES.indexOf(mode);

export const KEY_MODES = ["OFF", "GREEN"] as const;

export const KEY_OFF = 0;

export const KEY_GREEN = 1;

export interface RangeParam {
  readonly key: string;
  readonly label: string;
  readonly max: number;
  readonly min: number;
  readonly onlyWith?: string;
  readonly step: number;
  readonly type: "range";
  readonly value: number;
}

export interface SelectParam {
  readonly key: string;
  readonly label: string;
  readonly options: readonly string[];
  readonly type: "select";
  readonly value: number;
}

export type ParamSpec = RangeParam | SelectParam;

const range = (
  key: string,
  label: string,
  [min, max, step]: readonly [number, number, number],
  value: number,
  onlyWith?: string
): RangeParam =>
  onlyWith === undefined
    ? { key, label, max, min, step, type: "range", value }
    : { key, label, max, min, onlyWith, step, type: "range", value };

const select = (
  key: string,
  label: string,
  options: readonly string[],
  value = 0
): SelectParam => ({ key, label, options, type: "select", value });

const ENVELOPE_TIMING = ["CLIP START", "REPEAT"] as const;

export const EFFECT_PARAMS: Readonly<
  Record<EffectIdValue, readonly ParamSpec[]>
> = {
  "bare-raster": [
    range("raster", "BRIGHTNESS", [0, 1, 0.01], 0.3),
    select("picture", "SHOW PICTURE", ["OFF", "ON"], 1),
  ],
  camcorder: [
    range("sat", "SATURATION", [0, 2, 0.01], 1.1),
    range("warm", "WARMTH", [-1, 1, 0.01], 0.35),
    range("contrast", "CONTRAST", [0.5, 1.5, 0.01], 0.9),
    range("lift", "BLACK LIFT", [0, 0.3, 0.005], 0.06),
    range("bloom", "HIGHLIGHT BLOOM", [0, 1, 0.01], 0.35),
  ],
  crt: [
    range("curve", "CURVATURE", [0, 1, 0.01], 0.35),
    range("lines", "SCANLINES", [100, 720, 2], 288),
    range("scan", "SCANLINE DEPTH", [0, 1, 0.01], 0.35),
    range("mask", "RGB MASK", [0, 1, 0.01], 0.25),
    range("glow", "GLOW", [0, 1, 0.01], 0.3),
    range("vig", "VIGNETTE", [0, 1, 0.01], 0.45),
  ],
  datestamp: [
    select("style", "SHOWS", ["DATE + TIME", "DATE", "PLAY ▶", "PLAY + DATE"]),
    select("color", "COLOUR", ["WHITE", "AMBER", "GREEN"]),
    range("size", "SIZE", [0.5, 2, 0.05], 1),
    range("opacity", "OPACITY", [0, 1, 0.01], 0.9),
  ],
  degauss: [
    range("coil", "COIL", [0, 1, 0.01], 0.45),
    range("len", "SETTLE (FRAMES)", [4, 60, 1], 12),
    select("when", "WHEN", ENVELOPE_TIMING),
  ],
  "digital-glitch": [
    range("amount", "AMOUNT", [0, 1, 0.01], 0.5),
    range("step", "HOLD (FRAMES)", [1, 8, 1], 2),
  ],
  dither: [
    range("pixel", "PIXEL SIZE", [1, 10, 1], 2),
    range("levels", "LEVELS", [2, 8, 1], 4),
    select("palette", "PALETTE", ["FULL COLOUR", "MONO", "GREEN CRT", "AMBER"]),
  ],
  ghost: [
    range("decay", "TRAIL", [0, 0.97, 0.01], 0.6),
    range("split", "RGB SPLIT (PX)", [0, 16, 0.5], 3),
    range("drift", "TRAIL DRIFT (PX)", [-8, 8, 0.5], 1.5),
  ],
  "h-hold": [range("slip", "SLIP", [-0.6, 0.6, 0.005], 0.18)],
  "head-switch": [
    range("height", "HEIGHT", [0, 1, 0.01], 0.35),
    range("strength", "STRENGTH", [0, 1, 0.01], 0.7),
  ],
  hook: [
    range("bend", "BEND", [-0.3, 0.3, 0.005], 0.08),
    range("at", "TOP EDGE AT", [0, 0.9, 0.01], 0.3),
  ],
  "lens-finish": [
    range("distort", "DISTORTION", [0, 0.5, 0.005], 0.14),
    range("ca", "COLOUR FRINGES", [0, 0.2, 0.001], 0.019),
    range("vignette", "VIGNETTE", [0, 3, 0.05], 1.1),
    range("grain", "GRAIN", [0, 0.4, 0.005], 0.06),
  ],
  "light-leak": [
    range("amount", "AMOUNT", [0, 1, 0.01], 0.8),
    select("rhythm", "RHYTHM", ["FLASH", "HELD"]),
  ],
  "line-jitter": [
    range("amount", "AMOUNT (PX)", [0, 40, 0.5], 6),
    range("block", "LINES PER SLICE", [1, 40, 1], 3),
    range("rate", "CHANGES / SEC", [1, 60, 1], 24),
    range("density", "DENSITY", [0, 1, 0.01], 0.35),
    range("split", "RGB SPLIT", [0, 1, 0.01], 0.3),
  ],
  overlay: [
    select("mode", "BLEND", BLEND_MODES),
    range("opacity", "OPACITY", [0, 1, 0.01], 0.8),
    range("speed", "SPEED", [0.25, 2, 0.05], 1),
    select("key", "KEY GREEN", KEY_MODES),
    range("similarity", "KEY THRESHOLD", [0, 1, 0.01], 0.4, "key"),
    range("softness", "KEY SOFTNESS", [0, 0.5, 0.01], 0.08, "key"),
    range("spill", "SPILL CLEANUP", [0, 0.5, 0.01], 0.1, "key"),
  ],
  "rgb-split": [range("amount", "ABERRATION", [0, 0.05, 0.001], 0.013)],
  "scan-processor": [
    range("spacing", "LINE SPACING", [2, 24, 1], 6),
    range("amp", "DISPLACEMENT", [0, 160, 1], 40),
    range("thick", "LINE WIDTH", [0.3, 4, 0.1], 1.1),
    range("tint", "PHOSPHOR TINT", [0, 1, 0.01], 0.6),
    range("mix", "MIX", [0, 1, 0.01], 1),
  ],
  static: [range("amount", "AMOUNT", [0, 1, 0.01], 0.6)],
  "switch-on": [
    range("slow", "SLOWER", [1, 8, 0.25], 1),
    range("raster", "RASTER GLOW", [0, 2, 0.05], 1),
    select("when", "WHEN", ENVELOPE_TIMING),
  ],
  tracking: [
    range("strength", "BAND STRENGTH", [0, 1, 0.01], 0.5),
    range("height", "BAND HEIGHT", [0.01, 0.3, 0.005], 0.07),
    range("speed", "BAND SPEED", [-2, 2, 0.01], 0.35),
    range("roll", "ROLL CHANCE", [0, 1, 0.01], 0.15),
  ],
  "vhs-tape": [
    range("soft", "LUMA SOFTNESS", [0, 8, 0.1], 2.2),
    range("bleed", "CHROMA BLEED", [0, 30, 0.5], 9),
    range("shift", "CHROMA DELAY", [0, 12, 0.5], 3),
    range("noise", "TAPE NOISE", [0, 1, 0.01], 0.35),
    range("wobble", "WOBBLE", [0, 2, 0.01], 0.4),
    range("sat", "SATURATION", [0, 2, 0.01], 1.05),
  ],
};

export const defaultParams = (
  effectId: EffectIdValue
): Readonly<Record<string, number>> =>
  Object.fromEntries(
    EFFECT_PARAMS[effectId].map((param) => [param.key, param.value])
  );

const paramValue = (param: ParamSpec) =>
  param.type === "select"
    ? Schema.Int.check(
        Schema.isBetween({ maximum: param.options.length - 1, minimum: 0 })
      ).annotate({
        description: `${param.label}: option index, 0 = ${param.options.join(", ")}`,
      })
    : Schema.Finite.check(
        Schema.isBetween({ maximum: param.max, minimum: param.min })
      ).annotate({
        description: `${param.label}: ${param.min} to ${param.max}`,
      });

export const paramsSchema = (effectId: EffectIdValue) =>
  Schema.Struct(
    Object.fromEntries(
      EFFECT_PARAMS[effectId].map((param) => [param.key, paramValue(param)])
    )
  );

export const isParamShown = (
  param: ParamSpec,
  params: Readonly<Record<string, number>>
) =>
  param.type === "select" ||
  param.onlyWith === undefined ||
  (params[param.onlyWith] ?? 0) !== 0;
