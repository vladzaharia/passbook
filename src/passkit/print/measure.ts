// Text measurement for the print engine: advance-only widths from the generated metrics, wrap,
// ellipsis, auto-shrink and font runs. The same widths drive the PDF and SVG pens, so a line is as
// wide on paper as in the preview. The font split mirrors drawable() and runs() in
// modules/prints/pdf-fonts.ts; keep them in step.
import { PRINT_METRICS } from '../../generated/print-metrics.ts';
import type { SceneFace, SceneRun } from './scene.ts';

/** The five brand faces a design names; each has a Rubik or JetBrains Mono file and a Noto fallback. */
export type FontKey = 'regular' | 'medium' | 'semibold' | 'bold' | 'mono';

const BASE: Record<FontKey, SceneFace> = {
  regular: 'Rubik-Regular',
  medium: 'Rubik-Medium',
  semibold: 'Rubik-SemiBold',
  bold: 'Rubik-Bold',
  mono: 'JetBrainsMono-Bold',
};
const ALT: Record<FontKey, SceneFace> = {
  regular: 'NotoSans-Regular',
  medium: 'NotoSans-Regular',
  semibold: 'NotoSans-Bold',
  bold: 'NotoSans-Bold',
  mono: 'NotoSans-Bold',
};

interface Table {
  upem: number;
  adv: Map<number, number>;
}
const tables = new Map<SceneFace, Table>();

function table(face: SceneFace): Table {
  const hit = tables.get(face);
  if (hit) return hit;
  const raw = PRINT_METRICS[face];
  if (!raw) throw new Error(`No print metrics for ${face}.`);
  const adv = new Map<number, number>();
  for (const group of raw.adv.split(';')) {
    const [start, widths] = group.split(':') as [string, string];
    for (const [i, w] of widths.split(',').entries()) adv.set(Number(start) + i, Number(w));
  }
  const t = { upem: raw.upem, adv };
  tables.set(face, t);
  return t;
}

const covers = (face: SceneFace, cp: number) => table(face).adv.has(cp);

/**
 * Results are remembered per (face key, text) so a wrap, an ellipsis walk or a fit that asks again
 * does not normalise and split again. Entries are immutable and the maps are emptied at the cap, so
 * a long-lived isolate holds at most MEMO_CAP short strings per map.
 */
const MEMO_CAP = 2048;
const MEMO_TEXT_MAX = 400;
const drawn = new Map<string, { text: string; lossy: boolean }>();
const analysed = new Map<string, { runs: SceneRun[]; lossy: boolean }>();

const PLAIN = /^[\x20-\x7e]*$/;
const isPlain = (text: string) => PLAIN.test(text);
const ascii = new Map<string, boolean>();
/** Every printable ASCII character is in the face's own table (or, unless `own`, its fallback's). */
function asciiIn(key: FontKey, own: boolean): boolean {
  const id = `${key}${own ? 'b' : 'a'}`;
  let ok = ascii.get(id);
  if (ok === undefined) {
    ok = true;
    for (let cp = 0x20; cp < 0x7f; cp++)
      if (!covers(BASE[key], cp) && (own || !covers(ALT[key], cp))) ok = false;
    ascii.set(id, ok);
  }
  return ok;
}

/** Width of text set in one face, in the unit of `size`, plus `spacing` after each character. */
export function runWidth(face: SceneFace, text: string, size: number, spacing = 0): number {
  const t = table(face);
  let units = 0;
  let n = 0;
  for (const c of text) {
    units += t.adv.get(c.codePointAt(0) as number) ?? 0;
    n++;
  }
  return (units / t.upem) * size + spacing * n;
}

export function textWidth(runs: SceneRun[], size: number, spacing = 0): number {
  return runs.reduce((a, r) => a + runWidth(r.face, r.text, size, spacing), 0);
}

/**
 * Maps text to what the face (or its Noto fallback) can draw: compatibility forms fold quietly, a
 * character with no near form becomes its base letter or "?" and raises `lossy`.
 */
function drawable(key: FontKey, text: string): { text: string; lossy: boolean } {
  const k = `${key}\0${text}`;
  const hit = drawn.get(k);
  if (hit) return hit;
  const d = draw(key, text);
  if (text.length <= MEMO_TEXT_MAX) {
    if (drawn.size >= MEMO_CAP) drawn.clear();
    drawn.set(k, d);
  }
  return d;
}

function draw(key: FontKey, text: string): { text: string; lossy: boolean } {
  // Printable ASCII the face covers folds to itself: only runs of spaces collapse.
  if (isPlain(text) && asciiIn(key, false))
    return { text: text.replace(/ {2,}/g, ' '), lossy: false };
  const has = (cp: number) => covers(BASE[key], cp) || covers(ALT[key], cp);
  const ok = (s: string) => [...s].every((c) => has(c.codePointAt(0) as number));
  let out = '';
  let lossy = false;
  for (const ch of text.normalize('NFC').replace(/\s+/g, ' ')) {
    const folded = ch.normalize('NFKC');
    const base = ch.normalize('NFKD').replace(/\p{M}/gu, '');
    if (ok(ch)) out += ch;
    else if (ok(folded)) out += folded;
    else {
      lossy = true;
      out += base && ok(base) ? base : '?';
    }
  }
  return { text: out, lossy };
}

/**
 * Drawable text split into runs by face. A word with any character Rubik lacks goes whole to Noto
 * Sans, and the spaces between two such words go with them.
 */
export function fontRuns(key: FontKey, text: string): { runs: SceneRun[]; lossy: boolean } {
  const a = analyse(key, text);
  return { runs: a.runs.map((r) => ({ ...r })), lossy: a.lossy };
}

function analyse(key: FontKey, text: string): { runs: SceneRun[]; lossy: boolean } {
  const k = `${key}\0${text}`;
  const hit = analysed.get(k);
  if (hit) return hit;
  const a = split(key, text);
  if (text.length <= MEMO_TEXT_MAX) {
    if (analysed.size >= MEMO_CAP) analysed.clear();
    analysed.set(k, a);
  }
  return a;
}

function split(key: FontKey, text: string): { runs: SceneRun[]; lossy: boolean } {
  const d = drawable(key, text);
  const chars = [...d.text];
  const useAlt = chars.map(() => false);
  for (let i = 0, start = 0; i <= chars.length; i++) {
    if (i < chars.length && chars[i] !== ' ') continue;
    if (chars.slice(start, i).some((c) => !covers(BASE[key], c.codePointAt(0) as number)))
      for (let k = start; k < i; k++) useAlt[k] = true;
    start = i + 1;
  }
  chars.forEach((c, i) => {
    if (c === ' ' && useAlt[i - 1] && useAlt[i + 1]) useAlt[i] = true;
  });
  const runs: SceneRun[] = [];
  for (const [i, c] of chars.entries()) {
    const face = useAlt[i] ? ALT[key] : BASE[key];
    const last = runs.at(-1);
    if (last && last.face === face) last.text += c;
    else runs.push({ text: c, face });
  }
  if (d.text !== text && runs[0]) runs[0].src = text;
  return { runs, lossy: d.lossy };
}

/** The same sum as textWidth over fontRuns, without the runs when the text is one run of the face's own. */
function widthOf(key: FontKey, text: string, size: number, spacing: number): number {
  if (isPlain(text) && !text.includes('  ') && asciiIn(key, true)) {
    if (!text) return 0;
    const t = table(BASE[key]);
    let units = 0;
    for (let i = 0; i < text.length; i++) units += t.adv.get(text.charCodeAt(i)) as number;
    return (units / t.upem) * size + spacing * text.length;
  }
  return textWidth(analyse(key, text).runs, size, spacing);
}

/** Greedy wrap on spaces; a word wider than the line is broken by character. */
function wrap(key: FontKey, text: string, size: number, maxWidth: number, spacing: number) {
  const lines: string[] = [];
  /** Per line: true when it continues a word broken by character, so no space lies before it. */
  const cont: boolean[] = [];
  let broken = false;
  let line = '';
  let continues = false;
  const push = (l: string) => {
    lines.push(l);
    cont.push(continues);
    continues = false;
  };
  const fits = (s: string) => widthOf(key, s, size, spacing) <= maxWidth + 1e-9;
  for (const word of drawable(key, text).text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (fits(next)) {
      line = next;
      continue;
    }
    if (line) push(line);
    line = '';
    if (fits(word)) {
      line = word;
      continue;
    }
    broken = true;
    for (const c of word) {
      if (line && !fits(line + c)) {
        push(line);
        continues = true;
        line = '';
      }
      line += c;
    }
  }
  if (line || lines.length === 0) push(line);
  return { lines, cont, broken };
}

export function wrapText(
  key: FontKey,
  text: string,
  size: number,
  maxWidth: number,
  spacing = 0,
): string[] {
  return wrap(key, text, size, maxWidth, spacing).lines;
}

/** Cuts text to fit with a trailing ellipsis ("..." when no face has "…"). Text that fits is unchanged. */
export function ellipsize(
  key: FontKey,
  text: string,
  size: number,
  maxWidth: number,
  spacing = 0,
): string {
  const clean = drawable(key, text).text;
  if (widthOf(key, clean, size, spacing) <= maxWidth + 1e-9) return clean;
  const mark = covers(BASE[key], 0x2026) || covers(ALT[key], 0x2026) ? '…' : '...';
  const chars = [...clean];
  // Plain text of the face's own characters only grows with each character (and the cut drops
  // trailing spaces whole), so the longest prefix that fits is found by bisection; anything else walks.
  if (
    spacing >= 0 &&
    isPlain(clean) &&
    asciiIn(key, true) &&
    (mark === '...' || covers(BASE[key], 0x2026))
  ) {
    const cut = (n: number) => `${chars.slice(0, n).join('').trimEnd()}${mark}`;
    const within = (n: number) => widthOf(key, cut(n), size, spacing) <= maxWidth + 1e-9;
    if (!within(0)) return mark;
    let lo = 0;
    let hi = chars.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (within(mid)) lo = mid;
      else hi = mid - 1;
    }
    return cut(lo);
  }
  while (chars.length > 0) {
    chars.pop();
    const cut = `${chars.join('').trimEnd()}${mark}`;
    if (widthOf(key, cut, size, spacing) <= maxWidth + 1e-9) return cut;
  }
  return mark;
}

export interface FitInput {
  key: FontKey;
  text: string;
  /** Largest and smallest size to try. */
  size: [max: number, min: number];
  maxWidth: number;
  /** Most lines allowed. */
  lines: number;
  spacing?: number;
  /** Shrink step, default 0.1. */
  step?: number;
}

export interface FittedLine {
  text: string;
  runs: SceneRun[];
  width: number;
}

export interface Fitted {
  size: number;
  lines: FittedLine[];
  /** True when the text did not fit even at the smallest size and was cut with an ellipsis. */
  truncated: boolean;
  lossy: boolean;
}

/** The largest size in range at which the text wraps into `lines` lines without breaking a word. */
export function fitText(input: FitInput): Fitted {
  const { key, text, maxWidth, lines: limit, spacing = 0, step = 0.1 } = input;
  const [max, min] = input.size;
  const build = (size: number, rows: string[], truncated: boolean): Fitted => {
    const fitted = rows.map((row) => {
      const { runs } = fontRuns(key, row);
      return { text: row, runs, width: textWidth(runs, size, spacing) };
    });
    return { size, lines: fitted, truncated, lossy: fontRuns(key, text).lossy };
  };
  for (let size = max; size >= min - 1e-9; size = Math.round((size - step) * 1e6) / 1e6) {
    const w = wrap(key, text, size, maxWidth, spacing);
    if (w.lines.length <= limit && !w.broken) return build(size, w.lines, false);
  }
  const w = wrap(key, text, min, maxWidth, spacing);
  if (w.lines.length <= limit) return build(min, w.lines, false);
  const kept = w.lines.slice(0, limit);
  const tail = w.lines.slice(limit - 1).reduce((acc, l, i) => {
    const at = limit - 1 + i;
    return i === 0 ? l : `${acc}${w.cont[at] ? '' : ' '}${l}`;
  }, '');
  kept[limit - 1] = ellipsize(key, tail, min, maxWidth, spacing);
  return build(min, kept, true);
}
