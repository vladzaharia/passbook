import { COLORS } from './pdf-kit.ts';
import { ruleColor } from './staff-kit-guide.ts';
import { PACK_COPY } from './staff-kit-practice-copy.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

const HAIR = pt(1);

/** The keys of a Desk step and the button a touch screen taps instead. */
export interface StepKeys {
  caps: readonly string[];
  touch: string;
}

/** Desk shortcuts by step, as the operator's `?` sheet lists them (`SHORTCUTS` in src/web/scan/operator/keys.ts). */
export const DESK_KEYS: Readonly<Record<string, StepKeys>> = {
  'desk.find': { caps: ['⌘Z'], touch: 'Undo' },
  'desk.whos_in': { caps: ['O'], touch: 'Mark out' },
  'desk.family': { caps: ['⌘↵'], touch: PACK_COPY.tap },
  'desk.notes': { caps: ['N', '⌘↵'], touch: 'Note' },
  'desk.accepted': { caps: ['Esc'], touch: 'Close' },
};

/** Each cap as a Mac and a PC keyboard shows it: ⌘Z then Ctrl Z; a plain key once. */
export const capsOf = (k: StepKeys): string[] =>
  k.caps.flatMap((c) => {
    const pc = c.replace('⌘', 'Ctrl ');
    return pc === c ? [c] : [c, pc];
  });

const CHIP = 4;
const LINE = CHIP + 1.2;
const GLYPH = 2.6;
/** Key symbols no PDF font carries, drawn as icons. */
const GLYPHS: Readonly<Record<string, string>> = { '⌘': 'command', '↵': 'corner-down-left' };

const chipStyle = () => ({ ...typeStyle('eyebrow'), upper: false });

/** A cap split into text runs and icon glyphs. */
const parts = (cap: string): string[] => cap.split(/([⌘↵])/u).filter(Boolean);

function chipWidth(f: Flow, cap: string): number {
  const st = chipStyle();
  return parts(cap).reduce((w, p) => w + (GLYPHS[p] ? GLYPH : f.page.pen.measure(p, st)), 0) + 3;
}

/** A key cap: hairline box, text in the accent, ⌘ and ↵ as icons. */
function drawChip(f: Flow, cap: string, x: number, y: number, accent: string): void {
  const st = { ...chipStyle(), color: accent };
  f.page.rect({ x, y, w: chipWidth(f, cap), h: CHIP }, { stroke: accent, w: HAIR, r: 0.8 });
  let cx = x + 1.5;
  for (const p of parts(cap)) {
    const icon = GLYPHS[p];
    if (icon) {
      f.page.icon(icon, cx, y + (CHIP - GLYPH) / 2, GLYPH, accent);
      cx += GLYPH;
    } else {
      f.page.text(p, cx, y + (CHIP - f.page.pen.lineHeight(st)) / 2, st);
      cx += f.page.pen.measure(p, st);
    }
  }
}

const capStyle = (f: Flow) => typeStyle('caption', f.meta.size);

/** Chip rows: caps laid left to right, wrapping at `w`, then "/ touch". */
function layout(f: Flow, k: StepKeys, w: number): { text: string; x: number; row: number }[] {
  const pen = f.page.pen;
  const out: { text: string; x: number; row: number }[] = [];
  let x = 0;
  let row = 0;
  const place = (text: string, cw: number) => {
    if (x > 0 && x + cw > w) {
      x = 0;
      row++;
    }
    out.push({ text, x, row });
    x += cw + 1.2;
  };
  for (const c of capsOf(k)) place(c, chipWidth(f, c));
  place(`/ ${k.touch}`, pen.measure(`/ ${k.touch}`, capStyle(f)));
  return out;
}

/** Height of the What happened cell: chip rows, then the line. */
export function happenedHeight(f: Flow, w: number, text: string, keys?: StepKeys): number {
  const cap = capStyle(f);
  const rows = keys ? Math.max(...layout(f, keys, w).map((p) => p.row)) + 1 : 0;
  return rows * LINE + f.page.pen.wrap(text, w, cap, 8).length * f.page.pen.lineHeight(cap);
}

/** Draws the What happened cell at `x`, `y`. */
export function drawHappened(
  f: Flow,
  x: number,
  y: number,
  w: number,
  text: string,
  keys?: StepKeys,
): void {
  const cap = capStyle(f);
  let rows = 0;
  if (keys) {
    const acc = ruleColor(f.meta);
    for (const p of layout(f, keys, w)) {
      const py = y + p.row * LINE;
      if (p.text.startsWith('/ '))
        f.page.text(p.text, x + p.x, py + (CHIP - f.page.pen.lineHeight(cap)) / 2, {
          ...cap,
          color: COLORS.ink,
        });
      else drawChip(f, p.text, x + p.x, py, acc);
      rows = Math.max(rows, p.row + 1);
    }
  }
  f.page.para(text, x, y + rows * LINE, w, cap, 8);
}
