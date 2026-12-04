/** The palette roles (01 2.8, 02 1.9) and the card K rules (01 5). Pure. */
import { parseColor } from '../schema/image-pixels.ts';
import { greyContrast } from '../template/paper-ink.ts';
import type { PrintDesign } from './schema.ts';
import type { Colour } from './schema-base.ts';

export type Palette = Record<Colour, string>;

export interface PassColours {
  bg: string;
  fg: string;
  label: string;
}

export interface PaletteSource {
  pass: PassColours;
  brand?: PassColours;
  /** The org's own hex values per role; they win over the design's refs. */
  custom?: Partial<Record<Colour, string>>;
}

/** The K panel's black: ink text, rules, codes and the typed code on card. */
export const INK = '#000000';
export const PAPER = '#ffffff';
/** No fill on card stock is darker than this; pure black is for K items only. */
export const CARD_BLACK = '#141414';
const CARD_FLOOR = 0x14;
const MIN_CONTRAST = 4.5;
/** Fractional darkening per step when an accent is too pale to read on paper. */
const DARKEN_STEP = 0.05;

const hex = (rgb: readonly number[]) =>
  `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;

/** `#rrggbb` lower case, or undefined for anything unparseable. */
export function normColour(value: string | undefined): string | undefined {
  const rgb = parseColor(value);
  return rgb ? hex(rgb) : undefined;
}

function fromRef(ref: string | undefined, src: PaletteSource): string | undefined {
  if (!ref) return undefined;
  if (ref.startsWith('#')) return normColour(ref);
  const [from, key] = ref.split('.') as ['pass' | 'brand', keyof PassColours];
  return normColour((from === 'brand' ? (src.brand ?? src.pass) : src.pass)[key]);
}

function darken(colour: string, by: number): string {
  const rgb = parseColor(colour) ?? [0, 0, 0];
  return hex(rgb.map((c) => c * (1 - by)));
}

/**
 * The five roles for one print. A pale pass colour stays the background with a dark `fg`; it never
 * switches the print to mono. `ink` is always pure black.
 */
export function derivePalette(
  design: Pick<PrintDesign, 'palette'>,
  src: PaletteSource,
  mode: 'colour' | 'mono' = 'colour',
): Palette {
  if (mode === 'mono') return { bg: PAPER, fg: INK, accent: INK, ink: INK, paper: PAPER };
  const refs = design.palette ?? {};
  const pick = (role: Colour, fallback: string) =>
    normColour(src.custom?.[role]) ?? fromRef(refs[role], src) ?? normColour(fallback) ?? INK;
  const paper = pick('paper', PAPER);
  const bg = pick('bg', src.pass.bg);
  let fg = pick('fg', src.pass.fg);
  if (greyContrast(bg, fg) < MIN_CONTRAST)
    fg = greyContrast(bg, INK) >= greyContrast(bg, PAPER) ? INK : PAPER;
  const base = pick('accent', src.pass.label);
  let accent = base;
  for (let i = 1; greyContrast(accent, paper) < MIN_CONTRAST && i <= 20; i++)
    accent = darken(base, i * DARKEN_STEP);
  return { bg, fg, accent, ink: INK, paper };
}

/**
 * A fill colour as card stock prints it: each channel raised to at least 0x14, so a black fill is
 * #141414 and a dark navy or purple keeps its hue (#000033 prints #141433). Pure black is for K only.
 */
export function cardFill(colour: string, card: boolean): string {
  const rgb = card ? parseColor(colour) : undefined;
  return rgb ? hex(rgb.map((c) => Math.max(c, CARD_FLOOR))) : colour;
}

/** Text under 7 pt is always ink (02 1.1). */
export const textColour = (palette: Palette, role: Colour, pt: number): string =>
  pt < 7 ? INK : palette[role];

/** `colour` blended towards `backdrop`: `keep` 1 is the colour, 0 the backdrop. */
export function mix(colour: string, backdrop: string, keep: number): string {
  if (keep >= 1) return colour;
  const rgb = (c: string) => [1, 3, 5].map((i) => Number.parseInt(c.slice(i, i + 2), 16));
  const [a, b] = [rgb(colour), rgb(backdrop)];
  return hex(a.map((v, i) => v * keep + (b[i] ?? 0) * (1 - keep)));
}
