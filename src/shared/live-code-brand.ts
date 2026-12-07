/**
 * LiveCode colours. Foil Run is the default: a 3-stop ring sweep and a head. An org with `brand.liveCode` that
 * picks `brand` gets Foil Run in its own colours, same shape and motion. Every brand colour is held to 3:1 on
 * every surface of the theme; one that cannot be takes Foil Run's colour as it is, which is not held to 3:1
 * (Foil Run's light head is 2.89 on white). Pure, resolved per render: losing the plan falls back to Foil Run
 * at once while the stored setting stays. Wallet images are mono and never call this.
 */

export type LiveCodeTheme = 'light' | 'dark';
export type LiveCodeMode = 'foil' | 'brand';
/** Where a colour came from: the brand as given, its lightness shifted to hold contrast, or Foil Run's. */
export type LiveCodeSource = 'brand' | 'shifted' | 'foil';
type Stops = readonly [string, string, string];

export interface LiveCodePaint {
  /** What renders: `brand` when at least one ring stop is the org's. */
  mode: LiveCodeMode;
  ring: Stops;
  head: string;
  halo: string;
  /** Colours a module pops in: the ring stops, then the head. */
  beat: readonly string[];
  from: { ring: readonly [LiveCodeSource, LiveCodeSource, LiveCodeSource]; head: LiveCodeSource };
}

export interface LiveCodePaintInput {
  /** `branding.liveCode`; unset is Foil Run. */
  setting?: LiveCodeMode | undefined;
  /** The org's plan includes `brand.liveCode`. */
  entitled: boolean;
  /** `branding.accent`, `#rrggbb`. */
  accent?: string | null | undefined;
  /** A second brand colour, when the org has one. */
  primary?: string | null | undefined;
  theme: LiveCodeTheme;
}

export const FOIL_RUN: Record<LiveCodeTheme, { ring: Stops; head: string; halo: string }> = {
  light: { ring: ['#7A2FFF', '#2F5BFF', '#00A08A'], head: '#E07800', halo: '#FFB020' },
  dark: { ring: ['#A383FF', '#5C8BFF', '#2EE6C8'], head: '#FFC24D', halo: '#FFC24D' },
};

/** Surfaces each theme must hold on; dark includes a mid photo tone under the under-stroke. */
export const LIVE_CODE_SURFACES: Record<LiveCodeTheme, readonly string[]> = {
  light: ['#FFFFFF', '#F6F8FF'],
  dark: ['#060912', '#0B1426', '#43464A'],
};

/** WCAG non-text contrast. */
export const LIVE_CODE_MIN_CONTRAST = 3;
const STEP = 0.025;
const MAX_SHIFT = 0.15;
/** The head must stand apart from the ring it runs over (OKLab distance). */
const HEAD_DISTANCE = 0.15;
/** Hue and lightness steps between the stops when the org has one colour. */
const HUE_STEP = Math.PI / 6;
const L_STEP = 0.03;
/** Below this OKLab chroma an accent is grey: its stops sweep lightness toward the ground instead of hue. */
const GREY_CHROMA = 0.03;
const GREY_STEPS = [0.12, 0.06, 0] as const;

/** Ring stops sit at least this far apart (OKLab) after the contrast shift, so the ring never repeats or bunches. */
export const LIVE_CODE_STOP_GAP = 0.04;
const SPREAD_STEP = 0.02;
const SPREAD_MAX = 0.2;

const HEX = /^#[0-9a-fA-F]{6}$/;
type Lab = [number, number, number];

const rgbOf = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
const hexOf = (rgb: number[]) =>
  `#${rgb
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase()}`;
const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

const luminance = (hex: string) => {
  const [r = 0, g = 0, b = 0] = rgbOf(hex).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export function contrastRatio(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function toLab(hex: string): Lab {
  const [r = 0, g = 0, b = 0] = rgbOf(hex).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function linearOf([L, a, b]: Lab): number[] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (rgb: number[]) => rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

/** To sRGB hex; a colour outside sRGB keeps its lightness and hue and loses chroma until it fits. */
function fromLab([L, a, b]: Lab): string {
  const lab: Lab = [Math.min(1, Math.max(0, L)), a, b];
  let rgb = linearOf(lab);
  if (!inGamut(rgb)) {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 20; i++) {
      const k = (lo + hi) / 2;
      if (inGamut(linearOf([lab[0], a * k, b * k]))) lo = k;
      else hi = k;
    }
    rgb = linearOf([lab[0], a * lo, b * lo]);
  }
  return hexOf(rgb.map(gam));
}

const distance = (x: string, y: string) => {
  const a = toLab(x);
  const b = toLab(y);
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
};

/** Rotates the hue by `turn` radians and moves lightness by `dl`, in OKLab. */
function step(hex: string, turn: number, dl: number): string {
  const [L, a, b] = toLab(hex);
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  return fromLab([L + dl, a * cos - b * sin, a * sin + b * cos]);
}

const mid = (x: string, y: string) => {
  const a = toLab(x);
  const b = toLab(y);
  return fromLab([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
};

const holds = (hex: string, theme: LiveCodeTheme) =>
  LIVE_CODE_SURFACES[theme].every((bg) => contrastRatio(hex, bg) >= LIVE_CODE_MIN_CONTRAST);

/** As given; else lightness shifted toward contrast (darker on light, lighter on dark) up to 0.15; else null. */
function fitStop(hex: string, theme: LiveCodeTheme): { c: string; from: LiveCodeSource } | null {
  if (holds(hex, theme)) return { c: hex, from: 'brand' };
  const [L, a, b] = toLab(hex);
  const dir = theme === 'light' ? -1 : 1;
  for (let s = STEP; s <= MAX_SHIFT + 1e-9; s += STEP) {
    const shifted = fromLab([L + dir * s, a, b]);
    if (holds(shifted, theme)) return { c: shifted, from: 'shifted' };
  }
  return null;
}

type Fitted = { c: string; from: LiveCodeSource };

/**
 * The contrast shift moves each stop alone, so two can land on one colour. A stop closer than `LIVE_CODE_STOP_GAP` to an
 * earlier one moves in lightness (toward contrast first, then away) to the nearest value that still holds.
 */
function spreadStops(stops: Fitted[], theme: LiveCodeTheme): Fitted[] {
  const dir = theme === 'light' ? -1 : 1;
  // Foil Run fallback stops stay put; the brand stops spread against them as well.
  const out: Fitted[] = stops.map((stop) => stop);
  const fixed = new Set(stops.flatMap((stop, i) => (stop.from === 'foil' ? [i] : [])));
  const placed: string[] = stops.filter((_, i) => fixed.has(i)).map((stop) => stop.c);
  for (const [i, stop] of stops.entries()) {
    if (fixed.has(i)) continue;
    const clear = (c: string) => placed.every((o) => distance(c, o) >= LIVE_CODE_STOP_GAP);
    if (clear(stop.c)) {
      placed.push(stop.c);
      continue;
    }
    const [L, a, b] = toLab(stop.c);
    let moved: string | undefined;
    for (let s = SPREAD_STEP; s <= SPREAD_MAX + 1e-9 && !moved; s += SPREAD_STEP) {
      moved = [dir * s, -dir * s]
        .map((dl) => fromLab([L + dl, a, b]))
        .find((c) => holds(c, theme) && clear(c));
    }
    out[i] = moved ? { c: moved, from: 'shifted' } : stop;
    placed.push(out[i]?.c ?? stop.c);
  }
  return out;
}

function foilPaint(theme: LiveCodeTheme): LiveCodePaint {
  const f = FOIL_RUN[theme];
  return {
    mode: 'foil',
    ring: f.ring,
    head: f.head,
    halo: f.halo,
    beat: [...f.ring, f.head],
    from: { ring: ['foil', 'foil', 'foil'], head: 'foil' },
  };
}

/**
 * Three stops from the org's colours: primary, their midpoint, accent. A lone accent steps hue and lightness;
 * a grey one sweeps lightness toward the ground (0.12, 0.06, as given) so the ring still runs.
 */
function brandStops(accent: string, primary: string | undefined, theme: LiveCodeTheme): Stops {
  if (primary && primary !== accent) return [primary, mid(primary, accent), accent];
  const [, a, b] = toLab(accent);
  if (Math.hypot(a, b) < GREY_CHROMA) {
    const dir = theme === 'light' ? -1 : 1;
    const [x, y, z] = GREY_STEPS.map((dl) => step(accent, 0, dir * dl));
    return [x ?? accent, y ?? accent, z ?? accent];
  }
  return [step(accent, -HUE_STEP, -L_STEP), accent, step(accent, HUE_STEP, L_STEP)];
}

/** The head: the accent's complement, then its triad partners, then Foil Run's head; the first far enough from the ring. */
function headOf(accent: string, ring: Stops, theme: LiveCodeTheme) {
  const derived = [Math.PI, (2 * Math.PI) / 3, (-2 * Math.PI) / 3].flatMap((turn) => {
    const fitted = fitStop(step(accent, turn, 0), theme);
    return fitted ? [{ c: fitted.c, from: fitted.from }] : [];
  });
  const cands = [...derived, { c: FOIL_RUN[theme].head, from: 'foil' as const }];
  const gap = (c: string) => Math.min(...ring.map((r) => distance(c, r)));
  return (
    cands.find((h) => gap(h.c) >= HEAD_DISTANCE) ??
    cands.reduce((x, y) => (gap(y.c) > gap(x.c) ? y : x))
  );
}

/** The colours LiveCode renders in, for one theme. Foil Run unless the org picked brand, is entitled and has an accent. */
export function liveCodePaint(input: LiveCodePaintInput): LiveCodePaint {
  const { theme } = input;
  const accent = input.accent && HEX.test(input.accent) ? input.accent.toUpperCase() : undefined;
  if (input.setting !== 'brand' || !input.entitled || !accent) return foilPaint(theme);
  const primary =
    input.primary && HEX.test(input.primary) ? input.primary.toUpperCase() : undefined;
  const foil = FOIL_RUN[theme].ring;
  const fittedStops = brandStops(accent, primary, theme).map((c, i): Fitted => {
    const fitted = fitStop(c, theme);
    return fitted ?? { c: foil[i] ?? foil[0] ?? c, from: 'foil' };
  });
  const stops = spreadStops(fittedStops, theme);
  if (stops.every((s) => s.from === 'foil')) return foilPaint(theme);
  const [a, b, c] = stops as [(typeof stops)[0], (typeof stops)[0], (typeof stops)[0]];
  const ring: Stops = [a.c, b.c, c.c];
  const head = headOf(accent, ring, theme);
  return {
    mode: 'brand',
    ring,
    head: head.c,
    halo: head.c,
    beat: [...ring, head.c],
    from: { ring: [a.from, b.from, c.from], head: head.from },
  };
}
