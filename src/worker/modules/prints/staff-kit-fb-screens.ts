import type { RuleTone } from '../../../shared/staff-training/rule.ts';
import { COLORS } from './pdf-kit.ts';
import {
  aim,
  arrow,
  type Box,
  button,
  keypad,
  miniTag,
  phone,
  pinDots,
  step,
} from './staff-kit-draw-fb.ts';
import type { KitPage } from './staff-kit-model.ts';
import type { TagWords } from './staff-kit-practice-copy.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/** One drawn phone screen: draws into the screen box. */
export type Screen = (page: KitPage, s: Box, accent: string) => void;

export interface Shown {
  words: TagWords;
  tone: RuleTone;
}

const capB = { ...typeStyle('caption'), font: 'semibold' as const };
const cap = typeStyle('caption');

/** The scanner: the camera's aim, a verdict at the foot, and a button under it. */
export const scanScreen =
  (shown?: Shown, btn?: string, tap = true, note?: string): Screen =>
  (page, s, accent) => {
    let foot = s.y + s.h;
    const bh = 5.6;
    if (btn) {
      foot -= bh + 1;
      button(page, { x: s.x + 1, y: foot, w: s.w - 2, h: bh }, btn, accent, { primary: true, tap });
      foot -= 1;
    }
    if (shown) {
      const scratch = page.pen;
      const lines = scratch.wrap(shown.words.sub, s.w - 9, cap).length;
      const th = Math.max(6.2, scratch.lineHeight(capB) + lines * scratch.lineHeight(cap) + 1.6);
      foot -= th;
      miniTag(page, shown.words, shown.tone, { x: s.x + 1, y: foot, w: s.w - 2 });
      foot -= 1.5;
    }
    if (note) {
      foot -= page.pen.paraHeight(note, s.w - 2, capB) + 0.6;
      page.para(note, s.x + 1, foot, s.w - 2, capB);
      foot -= 1;
    }
    const top = s.y + 3;
    const side = Math.min(s.w - 8, foot - top - 3);
    if (side > 6) aim(page, { x: s.x + (s.w - side) / 2, y: top, w: side, h: side });
  };

/** A PIN pad: a title, its second line, the dots and the keys. */
export const pinScreen =
  (title: string, sub: string, on = 4): Screen =>
  (page, s) => {
    let y = s.y + 1;
    page.text(title, s.x + 1, y, capB);
    y += page.pen.lineHeight(capB);
    y += page.para(sub, s.x + 1, y, s.w - 2, cap) + 2;
    pinDots(page, s.x + s.w / 2, y, 4, on);
    y += 4;
    keypad(page, s.x + 1.5, y, s.w - 3);
  };

/** A list to pick from, with a button at the foot. */
export const listScreen =
  (title: string, sub: string, rows: readonly string[], btn: string): Screen =>
  (page, s, accent) => {
    let y = s.y + 1;
    page.text(title, s.x + 1, y, capB);
    y += page.pen.lineHeight(capB);
    y += page.para(sub, s.x + 1, y, s.w - 2, cap) + 2;
    rows.forEach((r, i) => {
      page.rect(
        { x: s.x + 1, y, w: s.w - 2, h: 5 },
        { stroke: i === 0 ? accent : COLORS.ink, w: pt(i === 0 ? 1.5 : 0.5), r: 1 },
      );
      page.icon('user-round', s.x + 2, y + 1, 3, COLORS.ink);
      page.text(r, s.x + 6, y + (5 - page.pen.lineHeight(capB)) / 2, capB);
      y += 6;
    });
    button(page, { x: s.x + 1, y: s.y + s.h - 6.6, w: s.w - 2, h: 5.6 }, btn, accent, {
      primary: true,
      tap: true,
    });
  };

/** A plain screen of short centred lines, the first one bold. */
export const wordsScreen =
  (lines: readonly string[], btn?: string): Screen =>
  (page, s, accent) => {
    let y = s.y + s.h * 0.3;
    lines.forEach((l, i) => {
      y += page.para(l, s.x + 1, y, s.w - 2, i === 0 ? capB : cap) + 0.6;
    });
    if (btn)
      button(page, { x: s.x + 1, y: s.y + s.h - 6.6, w: s.w - 2, h: 5.6 }, btn, accent, {
        primary: true,
        tap: true,
      });
  };

/** Phones in a row with arrows between them, each with a numbered caption under it. Returns the height used. */
export function phoneRow(
  page: KitPage,
  x: number,
  y: number,
  w: number,
  accent: string,
  items: readonly { screen: Screen; head?: string; body?: string }[],
  o: { gap?: number; h?: number; maxW?: number; arrows?: boolean } = {},
): number {
  const gap = o.gap ?? 7;
  const n = items.length;
  const pw = Math.min(o.maxW ?? 44, (w - (n - 1) * gap) / n);
  const ph = o.h ?? pw * 1.62;
  const step_ = n > 1 ? (w - n * pw) / (n - 1) : 0;
  let capH = 0;
  items.forEach((it, i) => {
    const px = x + i * (pw + step_);
    const s = phone(page, { x: px, y, w: pw, h: ph });
    it.screen(page, s, accent);
    if (i < n - 1 && o.arrows !== false)
      arrow(page, px + pw + 1.5, px + pw + step_ - 1.5, y + ph / 2);
    if (it.head)
      capH = Math.max(
        capH,
        step(page, px, y + ph + 2, pw + step_ - 3, String(i + 1), it.head, it.body ?? '', accent),
      );
  });
  return ph + (capH ? capH + 3 : 1);
}
