import type { RuleTone } from '../../../shared/staff-training/rule.ts';
import { COLORS } from './pdf-kit.ts';
import { readableOn } from './staff-kit-furniture.ts';
import type { KitPage } from './staff-kit-model.ts';
import type { TagWords } from './staff-kit-practice-copy.ts';
import { verdictShape } from './staff-kit-tag.ts';
import { pt, TAG_BORDER, typeStyle, WHITE } from './staff-kit-tokens.ts';

/** Drawn screens for the Rehearse to Curtain pages: phones, tablets, keys, steps and small tags. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const HAIR = pt(1);
const DASH: [number, number] = [pt(3), pt(2)];
type Size = 'standard' | 'large';
const cap = (size: Size = 'standard') => typeStyle('caption', size);
const capB = (size: Size = 'standard') => ({
  ...typeStyle('caption', size),
  font: 'semibold' as const,
});

/** A phone outline with its speaker slot; returns the screen inside it. */
export function phone(page: KitPage, b: Box): Box {
  page.rect(b, { fill: WHITE, stroke: COLORS.ink, w: pt(1.25), r: 3.2 });
  const sw = Math.min(8, b.w * 0.28);
  page.rect({ x: b.x + (b.w - sw) / 2, y: b.y + 1.6, w: sw, h: 1 }, { fill: COLORS.ink, r: 0.5 });
  return { x: b.x + 2, y: b.y + 4, w: b.w - 4, h: b.h - 6 };
}

/** A landscape tablet: a thick outline round a plain screen. */
export function tablet(page: KitPage, b: Box): Box {
  page.rect(b, { fill: WHITE, stroke: COLORS.ink, w: pt(2.5), r: 2.4 });
  return { x: b.x + 3, y: b.y + 3, w: b.w - 6, h: b.h - 6 };
}

/** The camera's aim corners inside `b`. */
export function aim(page: KitPage, b: Box, color: string = COLORS.ink): void {
  const l = Math.min(b.w, b.h) * 0.16;
  const w = pt(1.25);
  for (const [cx, cy, dx, dy] of [
    [b.x, b.y, 1, 1],
    [b.x + b.w, b.y, -1, 1],
    [b.x, b.y + b.h, 1, -1],
    [b.x + b.w, b.y + b.h, -1, -1],
  ] as const) {
    page.line(cx, cy, cx + dx * l, cy, color, w);
    page.line(cx, cy, cx, cy + dy * l, color, w);
  }
}

/** A button on a drawn screen: the primary one is outlined twice in the org colour. `tap` adds the finger. */
export function button(
  page: KitPage,
  b: Box,
  text: string,
  accent: string,
  o: { primary?: boolean; tap?: boolean } = {},
): void {
  const st = capB();
  if (o.primary) {
    page.rect(b, { stroke: accent, w: pt(2.5), r: 1.4 });
    page.rect(
      { x: b.x + 0.7, y: b.y + 0.7, w: b.w - 1.4, h: b.h - 1.4 },
      { fill: WHITE, stroke: COLORS.ink, w: pt(0.5), r: 1 },
    );
  } else page.rect(b, { fill: WHITE, stroke: COLORS.ink, w: HAIR, r: 1.4 });
  const lines = page.pen.wrap(text, b.w - 2, st);
  const lh = page.pen.lineHeight(st);
  lines.forEach((l, i) => {
    page.text(l, b.x, b.y + (b.h - lines.length * lh) / 2 + i * lh, st, 'center', b.w);
  });
  if (o.tap) page.icon('pointer', b.x + b.w - 2.5, b.y + b.h - 2.5, 5, COLORS.ink);
}

/** A row of PIN dots, the first `on` filled. */
export function pinDots(page: KitPage, cx: number, y: number, n: number, on: number): void {
  const d = 1.8;
  const gap = 1.4;
  const x0 = cx - (n * d + (n - 1) * gap) / 2;
  for (let i = 0; i < n; i++)
    page.rect(
      { x: x0 + i * (d + gap), y, w: d, h: d },
      { r: d / 2, ...(i < on ? { fill: COLORS.ink } : { stroke: COLORS.ink, w: HAIR }) },
    );
}

/** A 1 to 9, 0, delete keypad filling width `w`; returns its height. */
export function keypad(page: KitPage, x: number, y: number, w: number): number {
  const gap = 1;
  const kw = (w - 2 * gap) / 3;
  const kh = Math.min(4.2, kw * 0.6);
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];
  const st = { ...capB(), font: 'mono' as const };
  keys.forEach((k, i) => {
    if (!k) return;
    const kx = x + (i % 3) * (kw + gap);
    const ky = y + Math.floor(i / 3) * (kh + gap);
    page.rect({ x: kx, y: ky, w: kw, h: kh }, { stroke: COLORS.ink, w: pt(0.5), r: 0.8 });
    if (k === '⌫') page.icon('undo-2', kx + kw / 2 - 1.3, ky + kh / 2 - 1.3, 2.6, COLORS.ink);
    else page.text(k, kx, ky + (kh - page.pen.lineHeight(st)) / 2, st, 'center', kw);
  });
  return 4 * kh + 3 * gap;
}

/** A right arrow between drawn screens, centred at height `y`. */
export function arrow(page: KitPage, x1: number, x2: number, y: number, color = COLORS.ink): void {
  page.line(x1, y, x2 - 1, y, color, pt(1.25));
  page.poly(
    [
      [x2, y],
      [x2 - 1.8, y - 1.2],
      [x2 - 1.8, y + 1.2],
    ],
    { fill: color },
  );
}

/** A numbered disc in the org colour; returns its diameter. */
export function disc(page: KitPage, x: number, y: number, text: string, accent: string, d = 4.4) {
  page.rect({ x, y, w: d, h: d }, { fill: accent, r: d / 2 });
  const st = { ...capB(), color: readableOn(accent) };
  page.text(text, x, y + (d - page.pen.lineHeight(st)) / 2, st, 'center', d);
  return d;
}

/** A numbered caption: the disc, a bold head and its lines under it. Returns the height used. */
export function step(
  page: KitPage,
  x: number,
  y: number,
  w: number,
  n: string,
  head: string,
  body: string,
  accent: string,
  size: Size = 'standard',
): number {
  const d = disc(page, x, y, n, accent);
  const st = capB(size);
  const tx = x + d + 1.6;
  const hh = page.para(head, tx, y + 0.4, w - d - 1.6, st);
  const bh = body ? page.para(body, tx, y + 0.4 + hh, w - d - 1.6, cap(size)) : 0;
  return Math.max(d, hh + bh + 0.4);
}

/** A small outlined code chip in the org colour, such as P1; returns its width. */
export function codeChip(
  page: KitPage,
  text: string,
  x: number,
  y: number,
  accent: string,
): number {
  const st = { ...typeStyle('eyebrow'), color: accent, upper: false };
  const w = page.pen.measure(text, st) + 3;
  const h = 4;
  page.rect({ x, y, w, h }, { stroke: accent, w: HAIR, r: 0.8 });
  page.text(text, x, y + (h - page.pen.lineHeight(st)) / 2, st, 'center', w);
  return w;
}

/** A verdict tag sized for a drawn screen or a dense list; grows with its words. Returns its height. */
export function miniTag(
  page: KitPage,
  t: TagWords,
  tone: RuleTone,
  b: Omit<Box, 'h'>,
  size: Size = 'standard',
): number {
  const s = 4.2;
  const head = capB(size);
  const sub = cap(size);
  const tw = b.w - s - 3.4;
  const subLines = t.sub ? page.pen.wrap(t.sub, tw, sub).length : 0;
  const h = Math.max(s + 2, page.pen.lineHeight(head) + subLines * page.pen.lineHeight(sub) + 1.6);
  page.rect(
    { ...b, h },
    {
      fill: WHITE,
      stroke: TAG_BORDER[tone],
      w: HAIR,
      r: 1.2,
      ...(tone === 'grey' ? { dash: DASH } : {}),
    },
  );
  verdictShape(page, t.shape, tone, b.x + 1.2, b.y + (h - s) / 2, s);
  page.text(t.head, b.x + s + 2.2, b.y + 0.8, head);
  if (t.sub) page.para(t.sub, b.x + s + 2.2, b.y + 0.8 + page.pen.lineHeight(head), tw, sub);
  return h;
}

/** A note box with a coloured bar at the left and an icon: red for a rule, the org colour for a tip. */
export function barNote(
  page: KitPage,
  b: Omit<Box, 'h'>,
  icon: string,
  head: string,
  body: string,
  color: string,
): number {
  const st = typeStyle('action');
  const tw = b.w - 14;
  const hh = page.pen.paraHeight(head, tw, st);
  const bh = body ? page.pen.paraHeight(body, tw, cap()) : 0;
  const h = hh + bh + 5;
  page.rect({ ...b, h }, { fill: WHITE, stroke: color, w: pt(1.25), r: 1.6 });
  page.rect({ x: b.x, y: b.y, w: 1.6, h }, { fill: color, r: 0.8 });
  page.icon(icon, b.x + 4, b.y + (h - 5.5) / 2, 5.5, color);
  page.para(head, b.x + 12, b.y + 2.5, tw, st);
  if (body) page.para(body, b.x + 12, b.y + 2.5 + hh, tw, cap());
  return h;
}

/** A fill-in line with its label before it. */
export function fillLine(page: KitPage, x: number, y: number, w: number, label: string): void {
  const st = capB();
  const lw = page.text(label, x, y, st);
  const ly = y + page.pen.lineHeight(st) - 0.4;
  page.line(x + lw + 1.5, ly, x + w, ly, COLORS.ink, pt(0.75));
}

/** Cut marks at the four corners of `b`, outside it. */
export function cropMarks(page: KitPage, b: Box): void {
  const l = 4;
  const o = 1.5;
  for (const [cx, cy, dx, dy] of [
    [b.x, b.y, -1, -1],
    [b.x + b.w, b.y, 1, -1],
    [b.x, b.y + b.h, -1, 1],
    [b.x + b.w, b.y + b.h, 1, 1],
  ] as const) {
    page.line(cx + dx * o, cy, cx + dx * (o + l), cy, COLORS.ink, pt(0.5));
    page.line(cx, cy + dy * o, cx, cy + dy * (o + l), COLORS.ink, pt(0.5));
  }
}
