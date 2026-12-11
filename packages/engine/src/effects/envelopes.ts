import type { EnvelopeTime, Uniforms } from "./effect.js";

type Ease = (progress: number) => number;

const NEWTON_ITERATIONS = 8;

const NEWTON_MIN_SLOPE = 1e-6;

const NEWTON_PRECISION = 1e-14;

const BISECTION_ITERATIONS = 64;

const bezierAxis = (first: number, second: number, s: number) =>
  ((1 - 3 * second + 3 * first) * s + (3 * second - 6 * first)) * s * s +
  3 * first * s;

const bezierSlope = (first: number, second: number, s: number) =>
  (3 * (1 - 3 * second + 3 * first) * s + 2 * (3 * second - 6 * first)) * s +
  3 * first;

const newtonParameter = (x1: number, x2: number, x: number) => {
  let s = x;

  for (let iteration = 0; iteration < NEWTON_ITERATIONS; iteration += 1) {
    const slope = bezierSlope(x1, x2, s);

    if (Math.abs(slope) < NEWTON_MIN_SLOPE) {
      return null;
    }

    const error = bezierAxis(x1, x2, s) - x;

    if (Math.abs(error) < NEWTON_PRECISION) {
      return s;
    }

    s -= error / slope;
  }

  return null;
};

const bisectParameter = (x1: number, x2: number, x: number) => {
  let low = 0;
  let high = 1;

  for (let iteration = 0; iteration < BISECTION_ITERATIONS; iteration += 1) {
    const middle = (low + high) / 2;

    if (middle === low || middle === high) {
      break;
    }

    if (bezierAxis(x1, x2, middle) < x) {
      low = middle;
    } else {
      high = middle;
    }
  }

  return (low + high) / 2;
};

const cubicBezier =
  (x1: number, y1: number, x2: number, y2: number): Ease =>
  (x) => {
    if (x <= 0) {
      return 0;
    }

    if (x >= 1) {
      return 1;
    }

    const newton = newtonParameter(x1, x2, x);

    const s =
      newton !== null && newton >= 0 && newton <= 1
        ? newton
        : bisectParameter(x1, x2, x);

    return bezierAxis(y1, y2, s);
  };

export const outExpo = cubicBezier(0.16, 1, 0.3, 1);

export const outQuart = cubicBezier(0.25, 1, 0.5, 1);

export const outBackSoft = cubicBezier(0.3, 1.28, 0.6, 1);

const linear: Ease = (x) => Math.min(1, Math.max(0, x));

const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

const prog = (frame: number, start: number, end: number, ease: Ease) =>
  ease(clamp01((frame - start) / (end - start)));

const settle = (t: number, n: number) => clamp01(1 - t / n);

export interface Thump {
  readonly ca: number;
  readonly degauss: number;
  readonly jitter: number;
  readonly snow: number;
}

export const thump = (t: number, n: number): Thump => {
  const k = settle(t, n);
  const k2 = k * k;

  return { ca: 0.05 * k2, degauss: 0.45 * k2, jitter: 2 * k2, snow: 0.1 * k2 };
};

export const POWER_ON_FRAMES = 24;

export interface PowerOn {
  readonly bloom: number;
  readonly gain: number;
  readonly openX: number;
  readonly openY: number;
  readonly raster: number;
  readonly snow: number;
}

const STUTTER = [
  1, 0.5, 0.85, 0.35, 0.7, 0.25, 0.45, 0.14, 0.25, 0.08, 0.14, 0.04, 0.06, 0.02,
  0,
];

const SETTLED: PowerOn = {
  bloom: 0,
  gain: 1,
  openX: 1,
  openY: 1,
  raster: 0,
  snow: 0,
};

export const powerOn = (t: number): PowerOn => {
  if (t >= POWER_ON_FRAMES) {
    return SETTLED;
  }

  if (t < 1) {
    return {
      bloom: 0,
      gain: 0,
      openX: 0.0015,
      openY: 0.0015,
      raster: 0,
      snow: 0,
    };
  }

  const flare = 1 - prog(t, 3, 10, outQuart);

  const stutter = t < 9 ? 1 : (STUTTER[Math.min(14, Math.floor(t - 9))] ?? 0);

  return {
    bloom: 0.45 * flare,
    gain: 1 + 1.8 * flare,
    openX: lerp(0.015, 1, prog(t, 1, 4, outExpo)),
    openY: t < 4 ? 0.0035 : lerp(0.0035, 1, prog(t, 4, 12, outBackSoft)),
    raster: lerp(0.95, 0.27, prog(t, 4, 9, linear)) * stutter,
    snow: 0.14 * (1 - prog(t, 8, 24, linear)),
  };
};

export const degaussPeriod = (len: number) => Math.max(60, len + 30);

export const switchOnPeriod = (slow: number) =>
  30 + Math.ceil(POWER_ON_FRAMES * slow) + 45;

const repeats = (params: Uniforms) => (params.p_when ?? 0) > 0.5;

export const degaussUniforms = (
  at: EnvelopeTime,
  params: Uniforms
): Uniforms => {
  const len = Math.round(params.p_len ?? 12);
  const t = repeats(params) ? at.frame % degaussPeriod(len) : at.clipFrame;
  const fx = thump(t, len);

  return {
    e_ca: fx.ca,
    e_degauss: (fx.degauss / 0.45) * (params.p_coil ?? 0.45),
    e_jitter: fx.jitter,
    e_snow: fx.snow,
  };
};

export const switchOnTime = (at: EnvelopeTime, params: Uniforms) => {
  const slow = params.p_slow ?? 1;

  if (!repeats(params)) {
    return at.clipFrame / slow;
  }

  const k = at.frame % switchOnPeriod(slow);

  return k < 30 ? 0 : (k - 30) / slow;
};

export const switchOnUniforms = (
  at: EnvelopeTime,
  params: Uniforms
): Uniforms => {
  const fx = powerOn(switchOnTime(at, params));

  return {
    e_bloom: fx.bloom,
    e_gain: fx.gain,
    e_openx: fx.openX,
    e_openy: fx.openY,
    e_raster: fx.raster * (params.p_raster ?? 1),
    e_snow: fx.snow,
  };
};

const LEAK_FLASH = [1, 0.5, 0.2];

export const LEAK_FLASH_FRAMES = 6;

export const leakUniforms = (at: EnvelopeTime, params: Uniforms): Uniforms => {
  const second = Math.floor(at.frame / at.fps);
  const into = at.frame - Math.ceil(second * at.fps);
  const amount = params.p_amount ?? 0.8;

  if ((params.p_rhythm ?? 0) > 0.5) {
    return { e_leak: amount, e_seed: second };
  }

  const flash =
    into < LEAK_FLASH_FRAMES ? (LEAK_FLASH[Math.floor(into / 2)] ?? 0) : 0;

  return { e_leak: amount * flash, e_seed: second };
};
