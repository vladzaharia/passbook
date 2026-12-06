import { BUDDY_MM, BUDDY_RATIO, type BuddyPose } from '../../../shared/paper-buddy.ts';
import { COLORS } from './pdf-kit.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { ruleColor } from './staff-kit-guide.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/** Words only the rehearsal tables print. Verdict words, sounds and step text come from the app's constants. */
export const TABLE_COPY = {
  step: 'Step',
  read: 'Read',
  sameCode: 'Same code',
  more: 'More practice',
  finish: 'Finish on a test scanner before your first shift.',
  minutes: 'min',
  notes: 'Trainer notes',
} as const;

const PAD = 3.5;

/** The right-hand chip on the title row, e.g. "Rehearse · 5 min". Call right after `f.start`. */
export function chip(f: Flow, text: string): void {
  const st = typeStyle('title', f.meta.size);
  const ct = { ...typeStyle('eyebrow'), color: ruleColor(f.meta) };
  const dot = pt(5);
  const lead = pt(9) + dot + pt(5);
  const w = f.page.pen.measure(text, ct) + lead + pt(9);
  const h = pt(18);
  const top = f.y - pt(12) - f.page.pen.lineHeight(st);
  const y = top + (f.page.pen.lineHeight(st) - h) / 2;
  const x = f.g.x + f.g.w - w;
  f.page.rect({ x, y, w, h }, { stroke: ruleColor(f.meta), w: pt(1), r: h / 2 });
  const d = { x: x + pt(9), y: y + (h - dot) / 2, w: dot, h: dot };
  f.page.rect(d, { fill: ruleColor(f.meta), r: dot / 2 });
  f.page.text(text, x + lead, y + (h - f.page.pen.lineHeight(ct)) / 2, ct);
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
  f.filler(() => coachAt(f, text, pose, bw, bh));
}

function coachAt(f: Flow, text: string, pose: BuddyPose, bw: number, bh: number): void {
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
