import type { PaperDrawing } from '../../../web/paper/drawing.ts';
import { COLORS } from './pdf-kit.ts';
import { type Box, codeChip } from './staff-kit-draw-fb.ts';
import type { Screen } from './staff-kit-fb-screens.ts';
import { contentBottom, readableOn } from './staff-kit-furniture.ts';
import { ruleColor, tickBox } from './staff-kit-guide.ts';
import { PACK_COPY, type TagWords } from './staff-kit-practice-copy.ts';
import {
  CODE_CLEAR,
  codeAreaMm,
  codeOuter,
  type Flow,
  putCode,
} from './staff-kit-practice-flow.ts';
import { TABLE_COPY } from './staff-kit-practice-table.ts';
import { tagBox, tagFit } from './staff-kit-tag.ts';
import { pt, typeStyle, type VERDICT_COLORS } from './staff-kit-tokens.ts';

/** A code in the strip on top of a steps page: the drawing, its key chip (P1) and the short name. */
export interface KeyCode {
  drawing: PaperDrawing;
  key: string;
  name: string;
}

/** One step of a compact steps table. */
export interface SRow {
  disc: string;
  title: string;
  icon?: string;
  keys: readonly { key: string; name: string }[];
  doText?: string;
  notes: readonly string[];
  tag?: TagWords;
  tone?: keyof typeof VERDICT_COLORS;
  sound?: string;
  seeText?: string;
  /** A drawn screen beside the verdict, such as the Lobby tablet. */
  screen?: Screen;
  tick: boolean;
  /** Codes this step uses for the first time: they go in the strip of its page. */
  codes: readonly KeyCode[];
}

const DISC = 6;
const GAP = 4;
/** Width of the Trainer column at the right edge; every Trainer label starts at its left edge. */
export const TICK_W = 16;
const PAD = 2;
const SCREEN_W = 26;

const area = (f: Flow) => codeAreaMm(f.meta.size, f.g.page.w > 250);

interface Cols {
  doX: number;
  doW: number;
  seeX: number;
  seeW: number;
  tick: number;
}

function cols(f: Flow): Cols {
  const { g } = f;
  const rest = g.w - TICK_W - 2 * GAP;
  const doW = rest * 0.54;
  return { doX: g.x, doW, seeX: g.x + doW + GAP, seeW: rest - doW, tick: g.x + g.w - TICK_W };
}

/** How many codes fit across one strip row with 0.75 in between their symbols (quiet zones are clear paper). */
function perRow(f: Flow): number {
  let n = 1;
  while (n < 6 && f.g.w / (n + 1) - area(f) >= CODE_CLEAR) n++;
  return n;
}

/** The height of the strip for `codes`, 0 when there are none. */
export function stripHeight(f: Flow, codes: readonly KeyCode[]): number {
  const c0 = codes[0];
  if (!c0) return 0;
  const outer = codeOuter(c0.drawing, area(f)).outer;
  const rows = Math.ceil(codes.length / perRow(f));
  const one = outer + 6.5;
  return rows * one + (rows - 1) * (CODE_CLEAR - 6.5) + 3;
}

/** The codes of a page in even cells across the top, each with its key chip and name centred under it. */
export function keyStrip(f: Flow, codes: readonly KeyCode[]): void {
  const c0 = codes[0];
  if (!c0) return;
  const outer = codeOuter(c0.drawing, area(f)).outer;
  const n = Math.min(codes.length, perRow(f));
  const cell = f.g.w / n;
  const cap = typeStyle('caption', f.meta.size);
  const acc = ruleColor(f.meta);
  codes.forEach((c, i) => {
    if (i > 0 && i % n === 0) f.y += outer + 6.5 + CODE_CLEAR - 6.5;
    const cx = f.g.x + (i % n) * cell + cell / 2;
    const y = f.codeY('L', f.y);
    putCode(f.page, c.drawing, cx - outer / 2, y, area(f), f.meta.accent);
    const kw = f.page.pen.measure(c.key, { ...typeStyle('eyebrow'), upper: false }) + 3;
    const nw = f.page.pen.measure(c.name, cap);
    const lx = cx - (kw + 1.5 + nw) / 2;
    codeChip(f.page, c.key, lx, y + outer + 1.5, acc);
    f.page.text(c.name, lx + kw + 1.5, y + outer + 1.5 + (4 - f.page.pen.lineHeight(cap)) / 2, cap);
    if (i % n === n - 1 || i === codes.length - 1) f.noteCode('L', y + outer);
  });
  f.y += outer + 6.5 + 3;
}

function head(f: Flow, c: Cols): void {
  const eye = typeStyle('eyebrow');
  const lh = f.page.pen.lineHeight(eye);
  f.page.text(`${TABLE_COPY.step} · ${PACK_COPY.do}`, c.doX, f.y, eye, 'left', c.doW);
  f.page.text(PACK_COPY.see, c.seeX, f.y, eye, 'left', c.seeW);
  f.page.text(PACK_COPY.trainer, c.tick, f.y, eye, 'left', TICK_W);
  f.page.line(f.g.x, f.y + lh + 1, f.g.x + f.g.w, f.y + lh + 1, ruleColor(f.meta), pt(1.5));
  f.y += lh + 2.5;
}

export const headHeight = (f: Flow): number => f.page.pen.lineHeight(typeStyle('eyebrow')) + 2.5;

const textX = (c: Cols) => c.doX + DISC + 2.2;

function keysWidth(f: Flow, r: SRow): number {
  const cap = typeStyle('caption', f.meta.size);
  const eb = { ...typeStyle('eyebrow'), upper: false };
  return r.keys.reduce(
    (a, k) => a + f.page.pen.measure(k.key, eb) + 4.5 + f.page.pen.measure(k.name, cap) + 3,
    0,
  );
}

/** The height of one row. */
export function rowHeight(f: Flow, r: SRow): number {
  const c = cols(f);
  const pen = f.page.pen;
  const s = f.meta.size;
  const body = typeStyle('body', s);
  const cap = typeStyle('caption', s);
  const act = typeStyle('action', s);
  const tw = c.doW - DISC - 2.2;
  const kw = keysWidth(f, r);
  const titleW = kw > 0 && kw < tw * 0.5 ? tw - kw - 2 : tw;
  let left = pen.wrap(r.title, titleW, act, 3).length * pen.lineHeight(act);
  if (kw > 0 && titleW === tw) left += 5;
  if (r.doText) left += 1 + pen.wrap(r.doText, tw, body, 12).length * pen.lineHeight(body);
  for (const n of r.notes) left += 0.6 + pen.wrap(n, tw, cap, 4).length * pen.lineHeight(cap);
  const sw = r.screen ? c.seeW - SCREEN_W - 2.5 : c.seeW;
  let right = 0;
  if (r.tag) right = tagFit(f.page, r.tag, sw, s) + (r.sound ? 1 + pen.lineHeight(cap) : 0);
  else if (r.seeText) right = pen.wrap(r.seeText, sw, cap, 10).length * pen.lineHeight(cap);
  if (r.screen) right = Math.max(right, SCREEN_W * 0.62);
  return Math.max(DISC, left, right) + 2 * PAD;
}

function drawRow(f: Flow, c: Cols, r: SRow): void {
  const pg = f.page;
  const pen = pg.pen;
  const s = f.meta.size;
  const body = typeStyle('body', s);
  const cap = typeStyle('caption', s);
  const act = typeStyle('action', s);
  const h = rowHeight(f, r);
  const top = f.y + PAD;
  pg.rect({ x: c.doX, y: top, w: DISC, h: DISC }, { fill: f.meta.accent, r: DISC / 2 });
  const ds = typeStyle('action', s, readableOn(f.meta.accent));
  pg.text(r.disc, c.doX, top + (DISC - pen.lineHeight(ds)) / 2, ds, 'center', DISC);
  const tx = textX(c);
  const tw = c.doW - DISC - 2.2;
  const kw = keysWidth(f, r);
  const inline = kw > 0 && kw < tw * 0.5;
  let y = top + Math.max(0, (DISC - pen.lineHeight(act)) / 2);
  y += pg.para(r.title, tx, y, inline ? tw - kw - 2 : tw, act, 3);
  let kx = inline ? c.doX + c.doW - kw : tx;
  const ky = inline ? top + (DISC - 4) / 2 : y + 0.6;
  for (const k of r.keys) {
    kx += codeChip(pg, k.key, kx, ky, ruleColor(f.meta)) + 1.5;
    pg.text(k.name, kx, ky + (4 - pen.lineHeight(cap)) / 2, cap);
    kx += pen.measure(k.name, cap) + 3;
  }
  if (!inline && kw > 0) y += 5;
  if (r.doText) y += 1 + pg.para(r.doText, tx, y + 1, tw, body, 12);
  for (const n of r.notes)
    y += 0.6 + pg.para(n, tx, y + 0.6, tw, { ...cap, color: COLORS.muted }, 4);
  let sx = c.seeX;
  let sw = c.seeW;
  if (r.screen) {
    const b: Box = { x: c.seeX, y: top, w: SCREEN_W, h: SCREEN_W * 0.62 };
    r.screen(pg, b, f.meta.accent);
    sx += SCREEN_W + 2.5;
    sw -= SCREEN_W + 2.5;
  }
  if (r.tag) {
    const bh = tagBox(pg, { ...r.tag, tone: r.tone ?? 'green' }, sx, top, sw, s);
    if (r.sound) {
      pg.icon('volume-2', sx, top + bh + 1, 3.2, COLORS.ink);
      pg.text(r.sound, sx + 4.5, top + bh + 1, cap);
    }
  } else if (r.seeText) pg.para(r.seeText, sx, top, sw, cap, 10);
  if (r.tick) tickBox(pg, c.tick + (TICK_W - pt(10)) / 2, top + 0.5, ruleColor(f.meta));
  else pg.text(TABLE_COPY.read, c.tick, top + 0.5, cap, 'center', TICK_W);
  pg.line(f.g.x, f.y + h, f.g.x + f.g.w, f.y + h, COLORS.hair, pt(0.5));
  f.y += h;
}

/** Room left on the page. */
export const room = (f: Flow): number => contentBottom(f.g) - f.y;

/**
 * Lays `rows` out page by page: each page opens with the strip of the codes its steps use first,
 * then `before` (a note box of `extra` mm), the table head and the rows. `tail` mm must follow the
 * last row on its page, and the last page takes rows back until it is no lighter than the one before.
 */
export function stepPages(
  f: Flow,
  rows: readonly SRow[],
  opts: {
    extra?: (rows: readonly SRow[]) => number;
    before?: (rows: readonly SRow[]) => void;
    tail?: number;
  } = {},
): void {
  const fixed = headHeight(f) + 2;
  const used = (i: number, j: number) => {
    const span = rows.slice(i, j);
    return (
      stripHeight(
        f,
        span.flatMap((r) => r.codes),
      ) +
      (opts.extra?.(span) ?? 0) +
      span.reduce((a, r) => a + rowHeight(f, r), 0)
    );
  };
  const rest = contentBottom(f.g) - f.freshTop() - fixed;
  const chunks = planPages(rows.length, used, room(f) - fixed, rest, opts.tail ?? 0);
  chunks.forEach(([i, j], k) => {
    if (k > 0) f.next();
    const page = rows.slice(i, j);
    keyStrip(
      f,
      page.flatMap((r) => r.codes),
    );
    opts.before?.(page);
    const c = cols(f);
    head(f, c);
    for (const r of page) drawRow(f, c, r);
    f.y += 3;
  });
}

/**
 * Page breaks for `n` rows: greedy, then the tail is kept with at least one row, then the last page
 * takes rows from the one before while it stays the lighter of the two.
 */
export function planPages(
  n: number,
  used: (i: number, j: number) => number,
  first: number,
  rest: number,
  tail: number,
): [number, number][] {
  const chunks: [number, number][] = [];
  for (let i = 0; i < n; ) {
    const free = chunks.length ? rest : first;
    let j = i + 1;
    while (j < n && used(i, j + 1) <= free) j++;
    chunks.push([i, j]);
    i = j;
  }
  const freeOf = (k: number) => (k ? rest : first);
  const last = chunks.at(-1);
  if (!last) return chunks;
  if (used(last[0], last[1]) + tail > freeOf(chunks.length - 1) && last[1] - last[0] > 1) {
    chunks.push([last[1] - 1, last[1]]);
    last[1] -= 1;
  }
  const k = chunks.length - 1;
  const end = chunks[k];
  const prev = chunks[k - 1];
  if (!end || !prev) return chunks;
  while (prev[1] - prev[0] > 1) {
    const moved = used(prev[1] - 1, end[1]);
    if (moved + tail > rest || moved > used(prev[0], prev[1] - 1)) break;
    prev[1] -= 1;
    end[0] -= 1;
  }
  return chunks;
}
