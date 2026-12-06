import type { BuddyPose } from '../../../shared/paper-buddy.ts';
import { COLORS } from './pdf-kit.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { ruleColor, tickBox } from './staff-kit-guide.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/** Fills `{name}` placeholders; a placeholder with no value is dropped, never printed. */
export const fillWith = (s: string, vars: Record<string, string> = {}): string =>
  s
    .replace(/\{(\w+)\}/g, (_m, k: string) => vars[k] ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,:·])/g, '$1')
    .trim();

/** A text line list item: a bullet, or a trainer tick box. */
export interface Item {
  text: string;
  /** Bold lead before the text. */
  lead?: string;
}

const DOT = 1.1;

/** A section heading with a rule in the org colour under it. */
export function heading(f: Flow, text: string, right?: string): void {
  const st = typeStyle('heading', f.meta.size);
  f.need(pt(40));
  f.page.text(text, f.g.x, f.y, st);
  if (right) f.page.text(right, f.g.x + f.g.w, f.y, typeStyle('caption', f.meta.size), 'right', 0);
  f.y += f.page.pen.lineHeight(st) + 0.8;
  f.page.line(f.g.x, f.y, f.g.x + f.g.w, f.y, ruleColor(f.meta), pt(1.5));
  f.y += 2;
}

/** Plain lines under a heading; `mark` picks bullets or tick boxes. Each item stays whole on its page. */
export function items(
  f: Flow,
  list: readonly Item[],
  mark: 'dot' | 'tick' | 'none' = 'dot',
  x = f.g.x,
  w = f.g.w,
): void {
  const st = typeStyle('body', f.meta.size);
  const inset = mark === 'none' ? 0 : 6;
  for (const it of list) {
    const text = it.lead ? `${it.lead} ${it.text}` : it.text;
    const lines = f.page.pen.wrap(text, w - inset, st, 6).length;
    const h = lines * f.page.pen.lineHeight(st) + 1.4;
    f.need(h);
    if (mark === 'tick') tickBox(f.page, x, f.y + 0.3, ruleColor(f.meta));
    else if (mark === 'dot')
      f.page.rect(
        { x: x + 1, y: f.y + f.page.pen.lineHeight(st) / 2 - DOT / 2, w: DOT, h: DOT },
        { fill: ruleColor(f.meta), r: DOT / 2 },
      );
    if (it.lead) {
      const lead = { ...st, font: 'semibold' as const };
      const lw = f.page.text(it.lead, x + inset, f.y, lead);
      f.page.para(it.text, x + inset + lw + 1.2, f.y, w - inset - lw - 1.2, st, 6);
      // A wrapped lead line is rare; the measured height above already covers the wrap.
    } else f.page.para(it.text, x + inset, f.y, w - inset, st, 6);
    f.y += h;
  }
  f.y += 1.5;
}

/** A pill with a short label, left-aligned at x; returns its width. */
export function pill(f: Flow, label: string, x: number, y: number): number {
  const st = typeStyle('caption', f.meta.size);
  const w = f.page.pen.measure(label, st) + 4;
  const h = f.page.pen.lineHeight(st) + 1.2;
  f.page.rect({ x, y, w, h }, { fill: COLORS.white, stroke: COLORS.ink, w: pt(0.75), r: h / 2 });
  f.page.text(label, x + 2, y + 0.6, st);
  return w;
}

/** A row of pills that wraps inside the grid; advances the cursor. */
export function pills(f: Flow, labels: readonly string[]): void {
  const st = typeStyle('caption', f.meta.size);
  const h = f.page.pen.lineHeight(st) + 1.2;
  let x = f.g.x;
  f.need(h + 2);
  for (const l of labels) {
    const w = f.page.pen.measure(l, st) + 4;
    if (x + w > f.g.x + f.g.w) {
      x = f.g.x;
      f.y += h + 1.5;
      f.need(h + 2);
    }
    x += pill(f, l, x, f.y) + 2;
  }
  f.y += h + 2;
}

/** The Buddy and a speech tag of eight words or fewer, at the foot of the page's content. */
export function buddyNote(f: Flow, pose: BuddyPose, line: string): void {
  const s = 16;
  f.need(s + 2);
  const st = { ...typeStyle('action', f.meta.size) };
  const w = Math.min(f.g.w - s - 6, f.page.pen.measure(line, st) + 8);
  const x = f.g.x + f.g.w - s - w - 2;
  const y = Math.max(f.y, contentBottom(f.g) - s);
  f.page.rect(
    { x, y: y + 3, w, h: f.page.pen.lineHeight(st) + 4 },
    { fill: COLORS.white, stroke: ruleColor(f.meta), w: pt(1), r: 2 },
  );
  f.page.text(line, x + 4, y + 5, st);
  f.page.buddy({ x: f.g.x + f.g.w - s, y, w: s, h: s }, pose);
  f.y = y + s + 1;
}
