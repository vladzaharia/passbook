/** Guard against an org brand colour being mistaken for a state colour. State colours never change per
 * org; on a clash the surface drops the brand accent while the state is up. Frames mirror
 * `styles/state-tokens.css` (`state-brand.test.ts` fails when they differ). */

export type StateName = 'ok' | 'warn' | 'bad' | 'neu' | 'dec' | 'off';

export const STATE_FRAMES: Record<'dark' | 'light', Record<StateName, string>> = {
  dark: {
    ok: '#3ddc7a',
    warn: '#f2b441',
    bad: '#f2604e',
    neu: '#38bdf8',
    dec: '#8b93ff',
    off: '#9ca3af',
  },
  light: {
    ok: '#15803d',
    warn: '#b45309',
    bad: '#b91c1c',
    neu: '#0369a1',
    dec: '#4338ca',
    off: '#6b7280',
  },
};

/** Hue distance (degrees) under which two chromatic colours clash whatever their lightness. */
export const HUE_SAME = 12;
/** Hue distance (degrees) that, with equal lightness, still clashes; scales the ellipse. */
export const HUE_NEAR = 26;
/** Lightness difference (OKLab L, 0..1) that, with equal hue, still clashes; scales the ellipse. */
export const LIGHT_NEAR = 0.09;
/** Below this OKLCH chroma a colour reads as grey and its hue is meaningless. */
export const NEUTRAL_CHROMA = 0.04;
/** Lightness difference under which a grey brand clashes with the grey state. */
export const NEUTRAL_LIGHT_NEAR = 0.15;

interface Oklch {
  l: number;
  c: number;
  h: number;
}

const linear = (v: number): number => {
  const x = v / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};

export function hexToOklch(hex: string): Oklch | null {
  const t = hex.trim();
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(t);
  if (!m) return null;
  let digits = m[1] as string;
  if (digits.length === 3) digits = [...digits].map((d) => d + d).join('');
  digits = digits.slice(0, 6);
  const n = Number.parseInt(digits, 16);
  const r = linear((n >> 16) & 255);
  const g = linear((n >> 8) & 255);
  const b = linear(n & 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const mm = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lab = 0.2104542553 * l + 0.793617785 * mm - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * mm + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * mm - 0.808675766 * s;
  return { l: lab, c: Math.hypot(a, bb), h: ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360 };
}

function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function close(brand: Oklch, state: Oklch): boolean {
  const dl = Math.abs(brand.l - state.l);
  const brandGrey = brand.c < NEUTRAL_CHROMA;
  const stateGrey = state.c < NEUTRAL_CHROMA;
  if (brandGrey || stateGrey) return brandGrey && stateGrey && dl <= NEUTRAL_LIGHT_NEAR;
  const dh = hueDistance(brand.h, state.h);
  if (dh <= HUE_SAME) return true;
  return (dh / HUE_NEAR) ** 2 + (dl / LIGHT_NEAR) ** 2 <= 1;
}

/** Accepts #rgb, #rrggbb and #rrggbbaa (alpha ignored). Invalid input counts as a clash, so the surface drops the accent.
 * True when `brandHex` is close enough to the state's colour, in either theme, to be mistaken for it. */
export function stateClashesWithBrand(brandHex: string, state: StateName): boolean {
  const brand = hexToOklch(brandHex);
  if (!brand) return true;
  return (['dark', 'light'] as const).some((theme) => {
    const frame = hexToOklch(STATE_FRAMES[theme][state]);
    return frame ? close(brand, frame) : true;
  });
}
