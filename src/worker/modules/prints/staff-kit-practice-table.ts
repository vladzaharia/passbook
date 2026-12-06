import { BUDDY_MM, BUDDY_RATIO, type BuddyPose } from '../../../shared/paper-buddy.ts';
import { COLORS } from './pdf-kit.ts';
import { contentBottom, readableOn } from './staff-kit-furniture.ts';
import { ruleColor, SPIKE_OUT, tickBox } from './staff-kit-guide.ts';
import { PACK_COPY, type TagWords } from './staff-kit-practice-copy.ts';
import { codeOuter, type Flow, putCode } from './staff-kit-practice-flow.ts';
import type { RowCode } from './staff-kit-practice-row.ts';
import { tagBox, tagFit, tagHeight } from './staff-kit-tag.ts';
import { pt, typeStyle, type VERDICT_COLORS } from './staff-kit-tokens.ts';

/** Words only the rehearsal tables print. Verdict words, sounds and step text come from the app's constants. */
export const TABLE_COPY = {
  step: 'Step',
  read: 'Read',
  sameCode: 'Same code',
  more: 'More practice',
  finish: 'Finish on a test scanner before your first shift.',
  minutes: 'min',
} as const;

export interface TRow {
  disc?: string;
  title?: string;
  icon?: string;
  doText?: string;
  tag?: TagWords;
  tone?: keyof typeof VERDICT_COLORS;
  sound?: string;
  seeText?: string;
  code?: RowCode;
  /** Text in the scan column: "Type drew", "Same code · Step 2". */
  scanText?: string[];
  tick?: boolean;
  /** A read-only row: "Read" where the tick would be. */
  read?: boolean;
}

interface Layout {
  step: number;
  scan: number;
  scanW: number;
  doX: number;
  doW: number;
  seeX: number;
  seeW: number;
  tick: number;
  tickW: number;
}

const DISC = 6.5;
const GAP = 3;
const PAD = 3.5;
const B = SPIKE_OUT;

/** The column grid of a rehearsal table; `codeW` is the widest code box, 0 where a page has no codes. */
export function layoutOf(f: Flow, codeW: number): Layout {
  const { g } = f;
  const stepW = 32;
  const tickW = 16;
  const scanW = codeW > 0 ? codeW + 2 * B + 3 : 28;
  const rest = g.w - stepW - scanW - tickW - 3 * GAP;
  const doW = rest * 0.48;
  return {
    step: g.x,
    scan: g.x + stepW + GAP,
    scanW,
    doX: g.x + stepW + scanW + 2 * GAP,
    doW,
    seeX: g.x + stepW + scanW + doW + 3 * GAP,
    seeW: rest - doW,
    tick: g.x + g.w - tickW,
    tickW,
  };
}

/** The widest outer code box of `rows`. */
function codeWidthOf(rows: readonly TRow[], area: number): number {
  return Math.max(0, ...rows.map((r) => (r.code ? codeOuter(r.code.drawing, area).outer : 0)));
}

/** The right-hand chip on the title row, e.g. "Rehearse · 5 min". Call right after `f.start`. */
export function chip(f: Flow, text: string): void {
  const st = typeStyle('title', f.meta.size);
  const ct = { ...typeStyle('eyebrow'), color: ruleColor(f.meta) };
  const w = f.page.pen.measure(text, ct) + 2 * pt(7);
  const h = pt(16);
  const top = f.y - pt(12) - f.page.pen.lineHeight(st);
  const y = top + (f.page.pen.lineHeight(st) - h) / 2;
  const x = f.g.x + f.g.w - w;
  f.page.rect({ x, y, w, h }, { stroke: ruleColor(f.meta), w: pt(1), r: h / 2 });
  f.page.text(text, x, y + (h - f.page.pen.lineHeight(ct)) / 2, ct, 'center', w);
}

/** A dashed note box with the flask: what the page's codes are for. */
export function noteBox(f: Flow, text: string, dash = true): void {
  const body = typeStyle('body', f.meta.size);
  const w = f.g.w - 2 * PAD - 6;
  const h = f.page.pen.paraHeight(text, w, body, 6) + 2 * PAD - 1;
  f.page.rect(
    { x: f.g.x, y: f.y, w: f.g.w, h },
    {
      stroke: ruleColor(f.meta),
      w: pt(1),
      r: pt(5),
      ...(dash ? { dash: [pt(3), pt(2)] as [number, number] } : {}),
    },
  );
  f.page.icon('flask-conical', f.g.x + PAD, f.y + PAD - 0.5, 4.5, COLORS.ink);
  f.page.para(text, f.g.x + PAD + 6.5, f.y + PAD - 0.5, w, body, 6);
  f.y += h + 3;
}

function head(f: Flow, l: Layout, hasCode: boolean): void {
  const eye = typeStyle('eyebrow');
  const lh = f.page.pen.lineHeight(eye);
  const cols: [string, number, number][] = [
    [TABLE_COPY.step, l.step, 32],
    [hasCode ? PACK_COPY.scan : '', l.scan, l.scanW],
    [PACK_COPY.do, l.doX, l.doW],
    [PACK_COPY.see, l.seeX, l.seeW],
    [PACK_COPY.trainer, l.tick, l.tickW],
  ];
  for (const [t, x, w] of cols) if (t) f.page.text(t, x, f.y, eye, 'left', w);
  f.page.line(f.g.x, f.y + lh + 1, f.g.x + f.g.w, f.y + lh + 1, ruleColor(f.meta), pt(1));
  f.y += lh + 3;
}

interface Plan {
  h: number;
  tagBelow: boolean;
  doH: number;
}

/** A row with no code and no verdict tag reads across the scan, do and see columns. */
function wide(r: TRow): boolean {
  return !r.code && !r.tag && !r.scanText;
}

function plan(f: Flow, l: Layout, r: TRow, area: number): Plan {
  const pen = f.page.pen;
  const size = f.meta.size;
  const body = typeStyle('body', size);
  const cap = typeStyle('caption', size);
  const act = typeStyle('action', size);
  const stepH = r.title
    ? Math.max(DISC, pen.lineHeight(act)) +
      1.5 +
      pen.wrap(r.title, 32, act, 6).length * pen.lineHeight(act)
    : 0;
  if (wide(r)) {
    const w = l.tick - GAP - l.scan;
    const dh = r.doText ? pen.wrap(r.doText, w, body, 14).length * pen.lineHeight(body) : 0;
    const sh = r.seeText ? pen.wrap(r.seeText, w, cap, 8).length * pen.lineHeight(cap) : 0;
    return { h: Math.max(stepH, dh + (sh ? 1.5 + sh : 0), 12) + PAD, tagBelow: false, doH: dh };
  }
  const doH = r.doText ? pen.wrap(r.doText, l.doW, body, 14).length * pen.lineHeight(body) : 0;
  let seeH = 0;
  let tagBelow = false;
  if (r.tag) {
    const th = tagHeight(size);
    const need = th + pt(12) + Math.max(pen.measure(r.tag.head, act), pen.measure(r.tag.sub, cap));
    tagBelow = need > l.seeW;
    const tw = tagBelow ? l.seeX + l.seeW - l.doX : l.seeW;
    seeH = tagFit(f.page, r.tag, tw, size) + 1 + (r.sound ? pen.lineHeight(cap) : 0);
  } else if (r.seeText) seeH = pen.wrap(r.seeText, l.seeW, cap, 8).length * pen.lineHeight(cap);
  let scanH = 0;
  if (r.code) {
    const co = codeOuter(r.code.drawing, area).outer;
    scanH = co + 2 * B + 1 + pen.wrap(r.code.label, l.scanW, cap, 3).length * pen.lineHeight(cap);
  }
  if (r.scanText)
    scanH += r.scanText.reduce(
      (a, t) => a + pen.wrap(t, l.scanW, cap, 3).length * pen.lineHeight(cap),
      0,
    );
  const right = tagBelow ? doH + 1.5 + seeH : Math.max(doH, seeH);
  return { h: Math.max(stepH, right, scanH, 12) + PAD, tagBelow, doH };
}

/** Draws `rows` as a table with the code lift inside the row: a step and its code never separate, and no blank gap opens above a row. */
export function drawTable(f: Flow, rows: readonly TRow[], area: number): void {
  const l = layoutOf(f, codeWidthOf(rows, area));
  const hasCode = rows.some((r) => r.code);
  head(f, l, hasCode);
  const pen = f.page.pen;
  const size = f.meta.size;
  const cap = typeStyle('caption', size);
  const act = typeStyle('action', size);
  const body = typeStyle('body', size);
  for (const r of rows) {
    let p = plan(f, l, r, area);
    let lift = 0;
    const co = r.code ? codeOuter(r.code.drawing, area).outer : 0;
    if (r.code) lift = Math.max(0, f.codeY('L', f.y + B) - (f.y + B));
    if (f.y + p.h + lift > contentBottom(f.g)) {
      f.next();
      head(f, l, hasCode);
      lift = 0;
      p = plan(f, l, r, area);
    }
    const top = f.y;
    const pg = f.page;
    if (r.disc) {
      pg.rect({ x: l.step, y: top, w: DISC, h: DISC }, { fill: f.meta.accent, r: DISC / 2 });
      const ds = typeStyle('action', size, readableOn(f.meta.accent));
      pg.text(r.disc, l.step, top + (DISC - pen.lineHeight(ds)) / 2, ds, 'center', DISC);
      if (r.icon) pg.icon(r.icon, l.step + DISC + 2.5, top + 1, 4.5, COLORS.ink);
    }
    if (r.title) pg.para(r.title, l.step, top + DISC + 1.5, 32, act, 6);
    let sy = top;
    if (r.code) {
      const cy = top + B + lift;
      putCode(pg, r.code.drawing, l.scan + B, cy, area, f.meta.accent);
      f.noteCode('L', cy + co + B);
      sy = cy + co + B + 1;
      sy += pg.para(r.code.label, l.scan, sy, l.scanW, { ...act, size: cap.size }, 3);
    }
    for (const t of r.scanText ?? []) sy += pg.para(t, l.scan, sy, l.scanW, cap, 3);
    if (wide(r)) {
      const w = l.tick - GAP - l.scan;
      if (r.doText) pg.para(r.doText, l.scan, top, w, body, 14);
      if (r.seeText) pg.para(r.seeText, l.scan, top + p.doH + 1.5, w, cap, 8);
    } else if (r.doText) pg.para(r.doText, l.doX, top, l.doW, body, 14);
    if (wide(r)) {
      // drawn above
    } else if (r.tag) {
      const x = p.tagBelow ? l.doX : l.seeX;
      const y = p.tagBelow ? top + p.doH + 1.5 : top;
      const w = p.tagBelow ? l.seeX + l.seeW - l.doX : l.seeW;
      const bh = tagBox(pg, { ...r.tag, tone: r.tone ?? 'green' }, x, y, w, size);
      if (r.sound) {
        pg.icon('volume-2', x, y + bh + 1, 3.2, COLORS.ink);
        pg.text(r.sound, x + 4.5, y + bh + 1, cap);
      }
    } else if (r.seeText) pg.para(r.seeText, l.seeX, top, l.seeW, cap, 8);
    if (r.tick) tickBox(pg, l.tick + (l.tickW - pt(10)) / 2, top + 0.5, ruleColor(f.meta));
    else if (r.read) pg.text(TABLE_COPY.read, l.tick, top + 0.5, cap, 'center', l.tickW);
    const bottom = top + Math.max(p.h, r.code ? lift + p.h : 0);
    pg.line(f.g.x, bottom - 1.2, f.g.x + f.g.w, bottom - 1.2, COLORS.hair, pt(0.5));
    f.y = bottom;
  }
}

/** Boxes in a row at the foot of a table: solid, or dashed where the thing is missing. */
export function footBoxes(f: Flow, items: readonly { text: string; dash?: boolean }[]): void {
  const body = typeStyle('body', f.meta.size);
  const w = (f.g.w - (items.length - 1) * 4) / items.length;
  const h = Math.max(...items.map((i) => f.page.pen.paraHeight(i.text, w - 8, body, 4))) + 5;
  f.need(h + 2);
  items.forEach((it, i) => {
    const x = f.g.x + i * (w + 4);
    f.page.rect(
      { x, y: f.y, w, h },
      {
        stroke: ruleColor(f.meta),
        w: pt(1),
        r: pt(5),
        ...(it.dash ? { dash: [pt(3), pt(2)] as [number, number] } : {}),
      },
    );
    f.page.para(it.text, x + 4, f.y + 2.5, w - 8, body, 4);
  });
  f.y += h + 3;
}

/** The Buddy at the right with a speech tag: one per page, dropped where it would open a page of its own. */
export function coach(f: Flow, text: string, pose: BuddyPose): void {
  const bw = BUDDY_MM.default;
  const bh = bw * BUDDY_RATIO;
  if (f.y + bh + 3 > contentBottom(f.g)) return;
  const st = typeStyle('action', f.meta.size);
  const w = f.page.pen.measure(text, st) + 8;
  const h = Math.max(8, f.page.pen.lineHeight(st) + 4);
  const bx = f.g.x + f.g.w - bw;
  const sx = bx - 3 - w;
  const sy = f.y + (bh - h) / 2;
  f.page.rect(
    { x: sx, y: sy, w, h },
    { fill: COLORS.white, stroke: COLORS.ink, w: pt(1), r: pt(5) },
  );
  f.page.text(text, sx, sy + (h - f.page.pen.lineHeight(st)) / 2, st, 'center', w);
  f.page.buddy({ x: bx, y: f.y, w: bw, h: bh }, pose);
  f.y += bh + 2;
}
