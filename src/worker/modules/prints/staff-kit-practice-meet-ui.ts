import type { BuddyPose } from '../../../shared/paper-buddy.ts';
import { RULE, type RuleTone } from '../../../shared/staff-training/rule.ts';
import { COLORS } from './pdf-kit.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { buddySay } from './staff-kit-guide.ts';
import { fillExample } from './staff-kit-practice-copy.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import { runIn } from './staff-kit-shapes.ts';
import { verdictShape } from './staff-kit-tag.ts';
import { pt, TAG_BORDER, typeStyle } from './staff-kit-tokens.ts';

const HAIR = '#C9CED8';
const GAP = 4;

/** An outlined chip. Returns its width. */
export function pill(f: Flow, text: string, x: number, y: number): number {
  const st = typeStyle('caption', f.meta.size);
  const w = f.page.pen.measure(text, st) + pt(14);
  const h = f.page.pen.lineHeight(st) + pt(5);
  f.page.rect({ x, y, w, h }, { stroke: COLORS.ink, w: pt(0.75), r: h / 2 });
  f.page.text(text, x, y + pt(2.5), st, 'center', w);
  return w;
}

/** Chips in a row from the cursor; they wrap. Moves the cursor past them. */
export function pillRow(f: Flow, items: readonly string[], x = f.g.x, w = f.g.w): void {
  const st = typeStyle('caption', f.meta.size);
  const h = f.page.pen.lineHeight(st) + pt(5);
  let cx = x;
  for (const t of items) {
    const need = f.page.pen.measure(t, st) + pt(14);
    if (cx > x && cx + need > x + w) {
      cx = x;
      f.y += h + 2;
    }
    f.need(h + 2);
    cx += pill(f, t, cx, f.y) + 2;
  }
  f.y += h + 3;
}

/** A block heading in the Action size. */
export function heading(f: Flow, text: string): void {
  const st = typeStyle('action', f.meta.size);
  f.need(f.page.pen.lineHeight(st) * 3);
  f.y += 1;
  f.page.text(text, f.g.x, f.y, st);
  f.y += f.page.pen.lineHeight(st) + 1;
}

/** Wrapped body text across `w`; moves the cursor. */
export function words(
  f: Flow,
  text: string,
  o: { x?: number; w?: number; role?: 'body' | 'caption'; semi?: boolean } = {},
): void {
  const st = {
    ...typeStyle(o.role ?? 'body', f.meta.size),
    ...(o.semi ? { font: 'semibold' as const } : {}),
  };
  const w = o.w ?? f.g.w;
  const h = f.page.pen.wrap(text, w, st).length * f.page.pen.lineHeight(st);
  f.need(h + 1);
  f.page.para(text, o.x ?? f.g.x, f.y, w, st);
  f.y += h + 1.5;
}

/** Rows of cells at the given width fractions; the first column is semibold. A hairline sits above each row. */
export function table(f: Flow, fr: readonly number[], rows: readonly (readonly string[])[]): void {
  const avail = f.g.w - GAP * (fr.length - 1);
  const ws = fr.map((v) => v * avail);
  const xs = ws.map((_w, i) => f.g.x + ws.slice(0, i).reduce((a, b) => a + b + GAP, 0));
  const body = typeStyle('caption', f.meta.size);
  const first = { ...typeStyle('body', f.meta.size), font: 'semibold' as const };
  const lh = f.page.pen.lineHeight(body);
  const lhFirst = f.page.pen.lineHeight(first);
  for (const row of rows) {
    const lines = row.map((c, i) => f.page.pen.wrap(c, ws[i] ?? 10, i === 0 ? first : body).length);
    const h = Math.max(...lines.map((n, i) => n * (i === 0 ? lhFirst : lh))) + 3;
    f.need(h);
    f.page.line(f.g.x, f.y, f.g.x + f.g.w, f.y, HAIR, pt(0.5));
    row.forEach((c, i) => {
      f.page.para(c, xs[i] ?? f.g.x, f.y + 1.5, ws[i] ?? 10, i === 0 ? first : body);
    });
    f.y += h;
  }
  f.y += 2;
}

/** The page's one Buddy and its line, at most eight words. */
export function coach(f: Flow, pose: BuddyPose, line: string): void {
  const size = 18;
  if (f.y + size + 2 > contentBottom(f.g)) return;
  f.filler(() => buddySay(f.page, f.meta, { x: f.g.x, y: f.y, w: size, h: size }, pose, line, 70));
  f.y += size + 2;
}

export const ex = (s: string, extra: Record<string, string> = {}): string => fillExample(s, extra);

/** A block heading over a 1 pt ink rule, at any column. Returns where the block's content starts. */
export function ruleHead(f: Flow, text: string, x: number, y: number, w: number): number {
  const st = { ...typeStyle('heading', f.meta.size), size: pt(14), lh: 1.2 };
  if (x === f.g.x) {
    f.y = y;
    f.need(f.page.pen.lineHeight(st) + pt(60));
    y = f.y;
  }
  f.page.text(text, x, y, st);
  const ry = y + f.page.pen.lineHeight(st) + pt(5);
  f.page.line(x, ry, x + w, ry, COLORS.ink, pt(1));
  return ry + pt(9);
}

/**
 * A boxed note in a verdict tone: the tone's shape at left, then a bold run-in head and the line.
 * Moves the cursor past it.
 */
export function callout(f: Flow, tone: RuleTone, head: string, line: string): void {
  const p = f.page;
  const pad = pt(12);
  const s = pt(22);
  const tx = f.g.x + pad + s + pt(12);
  const tw = f.g.x + f.g.w - pad - tx;
  const body = { ...typeStyle('body', f.meta.size), size: pt(11) };
  const bold = { ...body, font: 'semibold' as const };
  const th = runIn(p, head, line, tx, 0, tw, bold, body, false);
  const h = Math.max(th, s) + 2 * pad;
  f.need(h + pt(10));
  const y = f.y + pt(4);
  p.rect({ x: f.g.x, y, w: f.g.w, h }, { stroke: TAG_BORDER[tone], w: pt(1.25), r: pt(8) });
  verdictShape(
    p,
    RULE.find((r) => r.tone === tone)?.shape ?? 'circle',
    tone,
    f.g.x + pad,
    y + (h - s) / 2,
    s,
  );
  runIn(p, head, line, tx, y + (h - th) / 2, tw, bold, body);
  f.y = y + h + pt(10);
}
