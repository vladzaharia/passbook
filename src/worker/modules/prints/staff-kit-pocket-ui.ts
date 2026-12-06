import type { TrainingRole } from '../../../shared/contracts/scan-practice.ts';
import { COLORS, type TextStyle } from './pdf-kit.ts';
import type { CardRow, FrontRow } from './staff-kit-cards-rows.ts';
import type { KitMeta } from './staff-kit-furniture.ts';
import type { KitPage } from './staff-kit-model.ts';
import { pt } from './staff-kit-tokens.ts';

export type CardStock = 'badge_insert' | 'cr80';

/** Face sizes in mm: a 3 x 4 in fold-over panel, and CR80 (3.375 x 2.125 in) landscape. */
export const FACE = {
  badge_insert: { w: 76.2, h: 101.6 },
  cr80: { w: 85.725, h: 53.975 },
} as const;

/** No ink inside 0.125 in of the trim. */
export const INSET = 3.175;
/** The top 0.3 in of a badge insert face is background only: the slot punch. */
export const SLOT = 7.62;

/** What one card prints, resolved from the session and the setup. */
export interface CardContent {
  role: TrainingRole;
  front: FrontRow[];
  /** The Lobby's front: what it says and what the staff do. */
  lobby: readonly { say: string; do: string }[];
  foot: string | null;
  back: CardRow[];
}

/** Text at an exact point size. Everything on a card is pure black: nothing is over 9 pt that needs colour. */
export function sized(font: TextStyle['font'], pts: number, lh = 1.2, upper = false): TextStyle {
  return {
    size: pt(pts),
    font,
    color: COLORS.ink,
    lh,
    ...(upper ? { upper: true, ls: 0.06 } : {}),
  };
}

/** `text` wrapped to `w`, at most as many lines as `budget` mm and `max` allow. */
export function fitLines(
  page: KitPage,
  text: string,
  w: number,
  st: TextStyle,
  max: number,
  budget = Number.POSITIVE_INFINITY,
): string[] {
  const n = Math.max(1, Math.min(max, Math.floor(budget / page.pen.lineHeight(st))));
  return page.pen.wrap(text, w, st, n);
}

/** Draws `lines` from `y`; returns the height used. */
export function drawLines(
  page: KitPage,
  lines: readonly string[],
  x: number,
  y: number,
  st: TextStyle,
): number {
  const lh = page.pen.lineHeight(st);
  for (const [i, l] of lines.entries()) page.text(l, x, y + i * lh, st);
  return lines.length * lh;
}

/**
 * The most whole items that join into `max` lines; when some do not fit, the last line ends in "…"
 * and `dropped` counts them.
 */
export function fitItems(
  page: KitPage,
  items: readonly string[],
  w: number,
  st: TextStyle,
  max: number,
): { lines: string[]; dropped: number } {
  for (let n = items.length; n > 0; n--) {
    const text = `${items.slice(0, n).join(' · ')}${n < items.length ? ' · …' : ''}`;
    const lines = page.pen.wrap(text, w, st);
    if (lines.length <= max) return { lines, dropped: items.length - n };
  }
  if (items.length === 0) return { lines: [], dropped: 0 };
  return { lines: page.pen.wrap(items.join(' · '), w, st, max), dropped: items.length - 1 };
}

/**
 * `text` in at most `max` lines. When it does not fit, whole sentences are kept, else whole words,
 * and the last line ends in "…". Nothing is cut inside a word and no word is repeated.
 */
export function cutText(
  page: KitPage,
  text: string,
  w: number,
  st: TextStyle,
  max: number,
): string[] {
  const all = page.pen.wrap(text, w, st);
  if (all.length <= max) return all;
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const words = text.split(/\s+/).filter(Boolean);
  for (const parts of [sentences, words]) {
    for (let n = parts.length - 1; n > 0; n--) {
      const lines = page.pen.wrap(`${parts.slice(0, n).join(' ')}…`, w, st);
      if (lines.length <= max) return lines;
    }
  }
  return page.pen.wrap(text, w, st, max);
}

/** The org's initial in an accent square. */
export function initialSquare(
  page: KitPage,
  meta: KitMeta,
  x: number,
  y: number,
  s: number,
  ink: string,
) {
  page.rect({ x, y, w: s, h: s }, { fill: meta.accent, r: pt(2.5) });
  const st = { ...sized('semibold', s > 6.8 ? 11 : 10), color: ink };
  const letter = ([...meta.orgName][0] ?? '').toUpperCase();
  page.text(letter, x, y + (s - page.pen.lineHeight(st)) / 2, st, 'center', s);
}

/** A label with a writing line after it, from `x` to `x + w`. Returns the height used. */
export function blankLine(
  page: KitPage,
  label: string,
  x: number,
  y: number,
  w: number,
  st: TextStyle,
): number {
  const lh = page.pen.lineHeight(st);
  const lw = page.text(label, x, y, st);
  page.line(x + lw + 1.6, y + lh - 0.5, x + w, y + lh - 0.5, COLORS.ink, 0.2);
  return lh;
}

/** A checklist line: a square outline and the text, wrapped to one line. Returns the height used. */
export function checkLine(
  page: KitPage,
  text: string,
  x: number,
  y: number,
  w: number,
  st: TextStyle,
  box: number,
): number {
  const lh = page.pen.lineHeight(st);
  page.rect({ x, y: y + (lh - box) / 2, w: box, h: box }, { stroke: COLORS.ink, w: 0.2 });
  const lines = page.pen.wrap(text, w - box - 1.2, st, 2);
  return drawLines(page, lines, x + box + 1.2, y, st);
}
