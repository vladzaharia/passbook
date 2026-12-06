import type { BuddyPose } from '../../../shared/paper-buddy.ts';
import { PERSONAS, type PersonaId } from '../../../shared/staff-training/personas.ts';
import type { RuleRow, VerdictRef } from '../../../shared/staff-training/rule.ts';
import type { PaperDrawing } from '../../../web/paper/drawing.ts';
import { COLORS } from './pdf-kit.ts';
import { codeChip, miniTag } from './staff-kit-draw-fb.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { ruleColor } from './staff-kit-guide.ts';
import type { KitPage } from './staff-kit-model.ts';
import { PACK_COPY, SOUND, type TagWords } from './staff-kit-practice-copy.ts';
import {
  CODE_CLEAR,
  codeAreaMm,
  codeOuter,
  type Flow,
  putCode,
} from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { buddyNote } from './staff-kit-practice-parts.ts';
import { verdictShape } from './staff-kit-tag.ts';
import { pt, typeStyle, VERDICT_COLORS } from './staff-kit-tokens.ts';

/** A block placed in a two-column flow: `draw` returns its height. */
export interface Unit {
  draw: (p: KitPage, x: number, y: number, w: number) => number;
  /** Stays in the column with the unit after it. */
  keep?: boolean;
  /** Starts the right column when the left one has anything in it. */
  col?: boolean;
}

export const COL_GAP = 6;

/** Lays units down the left column, then the right, then onto a fresh page of the section. */
export function columns(f: Flow, units: readonly Unit[], gap = COL_GAP): void {
  const w = (f.g.w - gap) / 2;
  const scratch = f.blank();
  const hOf = (u: Unit) => u.draw(scratch, 0, 0, w);
  let top = f.y;
  let ys = [f.y, f.y];
  let col = 0;
  units.forEach((u, i) => {
    const next = units[i + 1];
    const h = hOf(u) + (u.keep && next ? hOf(next) : 0);
    if (u.col && col === 0 && (ys[0] ?? 0) > top) col = 1;
    if ((ys[col] ?? 0) + h > contentBottom(f.g)) {
      if (col === 0) col = 1;
      if ((ys[col] ?? 0) + h > contentBottom(f.g)) {
        f.next();
        top = f.y;
        ys = [f.y, f.y];
        col = 0;
      }
    }
    const x = f.g.x + col * (w + gap);
    ys[col] = (ys[col] ?? 0) + u.draw(f.page, x, ys[col] ?? 0, w);
  });
  f.y = Math.max(...ys);
}

/** A colour group's head: its shape, heading and sound, the colour rule, the Do line and what to say. */
export function groupUnit(
  f: Flow,
  r: RuleRow,
  heading: string,
  doLine: string,
  say?: string,
  right?: string,
): Unit {
  const size = f.meta.size;
  return {
    keep: true,
    draw: (p, x, y0, w) => {
      const y = y0 + 1.5;
      const hs = typeStyle('heading', size);
      const cap = typeStyle('caption', size);
      const s = 5.6;
      verdictShape(p, r.shape, r.tone, x, y, s);
      p.text(heading, x + s + 2, y + (s - p.pen.lineHeight(hs)) / 2, hs);
      const note = right ?? SOUND[r.tone];
      const sw = p.pen.measure(note, cap);
      p.text(note, x + w, y + (s - p.pen.lineHeight(cap)) / 2, cap, 'right', 0);
      if (!right) p.icon('volume-2', x + w - sw - 4, y + s / 2 - 1.5, 3, COLORS.ink);
      let h = s + 2.7;
      p.line(x, y0 + h, x + w, y0 + h, VERDICT_COLORS[r.tone], pt(1.5));
      h += 2;
      const body = { ...typeStyle('body', size), font: 'semibold' as const };
      if (doLine) h += p.para(doLine, x, y0 + h, w, body) + 0.6;
      if (say) {
        const eb = typeStyle('eyebrow', size);
        const lw = p.text(PACK_COPY.say, x, y0 + h + 0.3, eb) + 1.5;
        h += p.para(`“${say}”`, x + lw, y0 + h, w - lw, cap) + 0.6;
      }
      return h + 1.2;
    },
  };
}

/** The persona code that gives `ref` in practice, when this pack prints it. */
export function personaOf(ref: VerdictRef, input: PracticeInput): string | null {
  for (const p of Object.values(PERSONAS)) {
    const v = p.verdict;
    if (!v || !p.label || !input.codes.byPersona[p.id as PersonaId]) continue;
    if (v.tone !== ref.tone) continue;
    if ('reason' in v && 'reason' in ref && v.reason === ref.reason) return p.label;
    if ('word' in v && 'word' in ref && v.word === ref.word) return p.label;
  }
  return null;
}

/** A tag in a list, its practice code chip at the right. */
export function tagUnit(
  f: Flow,
  words: TagWords,
  ref: VerdictRef,
  label: string | null,
  share = 0.82,
): Unit {
  return {
    draw: (p, x, y, w) => {
      const h = miniTag(p, words, ref.tone, { x, y, w: w * share }, f.meta.size);
      if (label) codeChip(p, label, x + w - 9, y + (h - 4) / 2, ruleColor(f.meta));
      return h + 1.4;
    },
  };
}

/** A unit drawn by `draw` at a fixed height. */
export const fixed = (
  h: number,
  draw: (p: KitPage, x: number, y: number, w: number) => void,
  keep = false,
): Unit => ({
  keep,
  draw: (p, x, y, w) => {
    draw(p, x, y, w);
    return h;
  },
});

/** Practice codes in a row across the page, 0.75 in apart, each with its label under it. */
export function codeStrip(
  f: Flow,
  codes: readonly { drawing: PaperDrawing; label: string }[],
): void {
  const c0 = codes[0];
  if (!c0) return;
  const area = codeAreaMm(f.meta.size, f.g.page.w > 250);
  const outer = codeOuter(c0.drawing, area).outer;
  const lab = typeStyle('caption', f.meta.size);
  const h = outer + f.page.pen.lineHeight(lab) + 3;
  f.need(h);
  let x = f.g.x;
  for (const c of codes) {
    if (x + outer > f.g.x + f.g.w) {
      f.y += h + CODE_CLEAR - 3;
      f.need(h);
      x = f.g.x;
    }
    const y = f.codeY('L', f.y);
    putCode(f.page, c.drawing, x, y, area, f.meta.accent);
    f.page.text(c.label, x, y + outer + 1, lab);
    x += outer + CODE_CLEAR + 6;
  }
  f.noteCode('L', f.y + outer);
  f.y += h;
}

/** The Buddy's line at the foot, only where the page has room for it: it never opens a page of its own. */
export function buddyFit(f: Flow, pose: BuddyPose, line: string): void {
  if (f.y + 18 > contentBottom(f.g)) return;
  buddyNote(f, pose, line);
}

/** Practice codes two to a row inside a column, 0.75 in apart both ways, each with its label. */
export function codeGrid(
  f: Flow,
  codes: readonly { drawing: PaperDrawing; label: string }[],
): Unit {
  const area = codeAreaMm(f.meta.size, f.g.page.w > 250);
  const lab = typeStyle('caption', f.meta.size);
  return {
    draw: (p, x, y, w) => {
      const first = codes[0];
      if (!first) return 0;
      const outer = codeOuter(first.drawing, area).outer;
      const per = Math.max(1, Math.floor((w + CODE_CLEAR) / (outer + CODE_CLEAR)));
      const rowH = outer + p.pen.lineHeight(lab) + 1;
      codes.forEach((c, i) => {
        const cx = x + (i % per) * (outer + CODE_CLEAR);
        const cy = y + 3 + Math.floor(i / per) * (Math.max(rowH, outer + CODE_CLEAR) + 1);
        putCode(p, c.drawing, cx, cy, area, f.meta.accent);
        p.text(c.label, cx, cy + outer + 1, lab);
      });
      const rows = Math.ceil(codes.length / per);
      return 3 + rows * rowH + (rows - 1) * (Math.max(rowH, outer + CODE_CLEAR) + 1 - rowH) + 3;
    },
  };
}
