import type { PaperDrawing } from '../../../web/paper/drawing.ts';
import { COLORS } from './pdf-kit.ts';
import { type Box, codeChip } from './staff-kit-draw-fb.ts';
import { drawHappened, happenedHeight, type StepKeys } from './staff-kit-fb-happened.ts';
import type { Screen } from './staff-kit-fb-screens.ts';
import { contentBottom, readableOn } from './staff-kit-furniture.ts';
import { ruleColor, tickBox } from './staff-kit-guide.ts';
import { planPages } from './staff-kit-page-plan.ts';
import { PACK_COPY, type TagWords } from './staff-kit-practice-copy.ts';
import {
  CODE_CLEAR,
  CODES_PER_ROW,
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
  /** The pass code printed under a code that will not scan. */
  caption?: string;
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
  /** What happened, in its own column; a row with it and no verdict leaves You will see empty. */
  happened?: string;
  /** The Desk keys for this step, drawn above What happened. */
  stepKeys?: StepKeys;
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
  /** The What happened column; 0 wide when no row has one. */
  hapX: number;
  hapW: number;
  tick: number;
}

const wideOf = (rows: readonly SRow[]) => rows.some((r) => r.happened);

function cols(f: Flow, wide: boolean): Cols {
  const { g } = f;
  const tick = g.x + g.w - TICK_W;
  if (!wide) {
    const rest = g.w - TICK_W - 2 * GAP;
    const doW = rest * 0.54;
    return { doX: g.x, doW, seeX: g.x + doW + GAP, seeW: rest - doW, hapX: tick, hapW: 0, tick };
  }
  const rest = g.w - TICK_W - 3 * GAP;
  const doW = rest * 0.38;
  const seeW = rest * 0.34;
  const seeX = g.x + doW + GAP;
  const hapX = seeX + seeW + GAP;
  return { doX: g.x, doW, seeX, seeW, hapX, hapW: rest - doW - seeW, tick };
}

/** Codes across one strip row: at most 3, 1.5 in between their symbols (quiet zones are clear paper). */
function perRow(f: Flow): number {
  let n = 1;
  while (n < CODES_PER_ROW && f.g.w / (n + 1) - area(f) >= CODE_CLEAR - 1e-6) n++;
  return n;
}

/** The label lines under a code: key chip and name, then the pass code of a damaged one. */
const LABEL = 6.5;
const captionH = (f: Flow, codes: readonly KeyCode[]) =>
  codes.some((c) => c.caption) ? f.page.pen.lineHeight(typeStyle('code', f.meta.size)) + 1 : 0;

/** Strip rows start this far apart: 1.5 in between symbols, and room for the labels. */
const pitch = (f: Flow, outer: number, codes: readonly KeyCode[]) =>
  Math.max(area(f) + CODE_CLEAR, outer + LABEL + captionH(f, codes) + 2);

/** The height of the strip for `codes`, 0 when there are none. */
export function stripHeight(f: Flow, codes: readonly KeyCode[]): number {
  const c0 = codes[0];
  if (!c0) return 0;
  const outer = codeOuter(c0.drawing, area(f)).outer;
  const rows = Math.ceil(codes.length / perRow(f));
  return (rows - 1) * pitch(f, outer, codes) + outer + LABEL + captionH(f, codes) + 3;
}

/** The codes of a page in even cells across the top, each with its key chip and name centred under it. */
export function keyStrip(f: Flow, codes: readonly KeyCode[]): void {
  const c0 = codes[0];
  if (!c0) return;
  const outer = codeOuter(c0.drawing, area(f)).outer;
  const n = Math.min(codes.length, perRow(f));
  const cell = f.g.w / n;
  const cap = typeStyle('caption', f.meta.size);
  const mono = { ...typeStyle('code', f.meta.size), color: COLORS.ink };
  const acc = ruleColor(f.meta);
  const y0 = f.codeY('L', f.y);
  codes.forEach((c, i) => {
    const y = y0 + Math.floor(i / n) * pitch(f, outer, codes);
    const cx = f.g.x + (i % n) * cell + cell / 2;
    putCode(f.page, c.drawing, cx - outer / 2, y, area(f), f.meta.accent);
    const kw = f.page.pen.measure(c.key, { ...typeStyle('eyebrow'), upper: false }) + 3;
    const nw = f.page.pen.measure(c.name, cap);
    const lx = cx - (kw + 1.5 + nw) / 2;
    codeChip(f.page, c.key, lx, y + outer + 1.5, acc);
    f.page.text(c.name, lx + kw + 1.5, y + outer + 1.5 + (4 - f.page.pen.lineHeight(cap)) / 2, cap);
    if (c.caption) f.page.text(c.caption, cx - cell / 2, y + outer + LABEL, mono, 'center', cell);
    f.noteCode('L', y + outer);
  });
  f.y = y0 + stripHeight(f, codes);
}

function head(f: Flow, c: Cols, keyed: boolean): void {
  const eye = typeStyle('eyebrow');
  const lh = f.page.pen.lineHeight(eye);
  f.page.text(`${TABLE_COPY.step} · ${PACK_COPY.do}`, c.doX, f.y, eye, 'left', c.doW);
  f.page.text(PACK_COPY.see, c.seeX, f.y, eye, 'left', c.seeW);
  const lines = c.hapW > 0 ? f.page.para(hapLabel(keyed), c.hapX, f.y, c.hapW, eye, 2) : lh;
  f.page.text(PACK_COPY.trainer, c.tick, f.y, eye, 'left', TICK_W);
  const h = Math.max(lh, lines);
  f.page.line(f.g.x, f.y + h + 1, f.g.x + f.g.w, f.y + h + 1, ruleColor(f.meta), pt(1.5));
  f.y += h + 2.5;
}

const hapLabel = (keyed: boolean) =>
  keyed ? `${PACK_COPY.keys} · ${PACK_COPY.happened}` : PACK_COPY.happened;

/** The table head's height: two lines when the What happened label wraps. */
export const headHeight = (f: Flow, rows: readonly SRow[] = []): number => {
  const eye = typeStyle('eyebrow');
  const c = cols(f, wideOf(rows));
  const lines = c.hapW > 0 ? f.page.pen.wrap(hapLabel(keyedOf(rows)), c.hapW, eye, 2).length : 1;
  return lines * f.page.pen.lineHeight(eye) + 2.5;
};

const keyedOf = (rows: readonly SRow[]) => rows.some((r) => r.stepKeys);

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
export function rowHeight(f: Flow, r: SRow, wide = false): number {
  const c = cols(f, wide);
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
  const hap = r.happened && c.hapW > 0 ? happenedHeight(f, c.hapW, r.happened, r.stepKeys) : 0;
  return Math.max(DISC, left, right, hap) + 2 * PAD;
}

function drawRow(f: Flow, c: Cols, r: SRow): void {
  const pg = f.page;
  const pen = pg.pen;
  const s = f.meta.size;
  const body = typeStyle('body', s);
  const cap = typeStyle('caption', s);
  const act = typeStyle('action', s);
  const h = rowHeight(f, r, c.hapW > 0);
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
  if (r.happened && c.hapW > 0) drawHappened(f, c.hapX, top, c.hapW, r.happened, r.stepKeys);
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
 * When the rows run over, `turn` (of `h` mm) closes the first page.
 */
export function stepPages(
  f: Flow,
  rows: readonly SRow[],
  opts: {
    extra?: (rows: readonly SRow[]) => number;
    before?: (rows: readonly SRow[]) => void;
    tail?: number;
    turn?: { h: number; draw: () => void };
  } = {},
): void {
  const wide = wideOf(rows);
  const fixed = headHeight(f, rows) + 2;
  const used = (i: number, j: number) => {
    const span = rows.slice(i, j);
    return (
      stripHeight(
        f,
        span.flatMap((r) => r.codes),
      ) +
      (opts.extra?.(span) ?? 0) +
      span.reduce((a, r) => a + rowHeight(f, r, wide), 0)
    );
  };
  const rest = contentBottom(f.g) - f.freshTop() - fixed;
  const plan = (cut: number) =>
    planPages(rows.length, used, room(f) - fixed - cut, rest, opts.tail ?? 0);
  const once = plan(0);
  const turn = once.length > 1 ? opts.turn : undefined;
  const chunks = turn ? plan(turn.h) : once;
  chunks.forEach(([i, j], k) => {
    if (k > 0) f.next();
    const page = rows.slice(i, j);
    keyStrip(
      f,
      page.flatMap((r) => r.codes),
    );
    opts.before?.(page);
    const c = cols(f, wide);
    head(f, c, keyedOf(rows));
    for (const r of page) drawRow(f, c, r);
    f.y += 3;
    if (k === 0) turn?.draw();
  });
}
