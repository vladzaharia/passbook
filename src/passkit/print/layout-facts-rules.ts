/**
 * `facts` with `rules`: the same label and value boxes, drawn as a ruled table. Rows take their
 * height from the laid-out text plus `pad`, so a rule lies on a row boundary and never through a
 * glyph box; the slot reports the table's real height (02 1.4, 1.7). Plain facts report no drops
 * (layout-facts.ts breaks silently); a table that loses rows says so with a `dropped` fit event.
 */
import { DOT_MM, type StockClass, TEXT_RANGE } from './check-types.ts';
import { LABEL_GAP, LABEL_PT, labelRole, type SetText, setLabel, setText } from './layout-text.ts';
import { type Draw, type FaceCtx, PT } from './layout-types.ts';
import { fontRuns, textWidth } from './measure.ts';
import { textColour } from './palette.ts';
import type { SceneItem } from './scene.ts';
import type { SlotOf } from './schema-slots.ts';

type FactsSlot = SlotOf<'facts'>;
export interface Entry {
  label: string | undefined;
  value: string;
}

/** Hairline floor on a card, in 300 dpi dots (02 1.4); the rule snaps to whole dots there. */
export const CARD_RULE_MIN_DOTS = 2;
/** Cell padding per stock, mm. */
export const RULE_PAD: Record<StockClass, number> = { card: 1, strip: 1.5, half: 2, page: 2 };
const RULE_WEIGHT: Record<StockClass, number> = {
  card: 3 * DOT_MM,
  strip: 0.25,
  half: 0.25,
  page: 0.25,
};
/** Values wrap onto this many whole-word lines before anything is cut. */
const VALUE_LINES = 2;

/** The rule weight in mm: the slot's, or the stock's default; whole dots on a card. */
export function ruleWeight(s: FactsSlot, stock: StockClass): number {
  const w = s.ruleWeight ?? RULE_WEIGHT[stock];
  return stock === 'card' ? Math.max(1, Math.round(w / DOT_MM)) * DOT_MM : w;
}

/** The widest single word of `text` at `mm`. */
function longestWord(text: string, mm: number): number {
  return Math.max(...text.split(/\s+/).map((w) => textWidth(fontRuns('medium', w).runs, mm)));
}

/** Columns that keep the longest word of every value whole at the smallest size. */
function columnsFor(ctx: FaceCtx, entries: Entry[], want: number, widthOf: (n: number) => number) {
  const min = TEXT_RANGE[ctx.stock].min * PT;
  const longest = Math.max(...entries.map((e) => longestWord(e.value, min)));
  let cols = want;
  while (cols > 1 && widthOf(cols) < longest) cols--;
  return cols;
}

export function drawRuledFacts(
  ctx: FaceCtx,
  rect: { x: number; y: number; w: number; h: number },
  s: FactsSlot,
  entries: Entry[],
  gap: number,
  pt: number,
): ReturnType<Draw> {
  const stock = ctx.stock;
  const w = ruleWeight(s, stock);
  // On a card every position is whole 300 dpi dots, so a rule prints with even dots.
  const dot = (v: number) => (stock === 'card' ? Math.round(v / DOT_MM) * DOT_MM : v);
  const pad = dot(s.pad ?? RULE_PAD[stock]);
  const cells = s.rules === 'cells';
  const inner = cells || s.frame === true;
  const want = Math.max(1, Math.min(s.columns ?? 3, entries.length));
  const x0 = rect.x + (inner ? w / 2 + pad : 0);
  const innerW = rect.w - (inner ? w + 2 * pad : 0);
  const cellW = (n: number) =>
    cells ? (rect.w - w) / n - w - 2 * pad : (innerW - gap * (n - 1)) / n;
  const cols = columnsFor(ctx, entries, want, cellW);
  const cw = cellW(cols);
  const minMm = TEXT_RANGE[ctx.stock].min * PT;
  const colX = (c: number) =>
    cells ? rect.x + w / 2 + c * ((rect.w - w) / cols) + w / 2 + pad : x0 + c * (cw + gap);
  const labelMm = LABEL_PT[stock] * PT;
  const labelH = labelMm + LABEL_GAP[stock];
  const min = Math.min(pt, TEXT_RANGE[stock].min);
  // Each cell set at y = 0; a row's content height is its tallest cell.
  const rows: { items: SceneItem[]; c: number }[] = [];
  for (let i = 0; i < entries.length; i += cols) {
    const items: SceneItem[] = [];
    let h = 0;
    for (const [c, e] of entries.slice(i, i + cols).entries()) {
      const x = colX(c);
      let vy = 0;
      const head = e.label ? setLabel(ctx, e.label, { x, y: 0, w: cw, h: labelMm * 2 }) : undefined;
      if (head) {
        items.push(...head.items);
        vy = labelH;
      }
      const box = { x, y: vy, w: cw, h: 100 };
      const role = labelRole(ctx, { ...box, y: rect.y }) === 'fg' ? 'fg' : 'ink';
      const set: SetText | undefined = setText({
        key: 'medium',
        text: e.value,
        rect: box,
        size: [pt, min],
        // A word that cannot fit the column whole is shrunk, then cut with an ellipsis on one line.
        lines: longestWord(e.value, minMm) > cw + 1e-9 ? 1 : VALUE_LINES,
        colour: (n) => textColour(ctx.palette, role, n),
      });
      if (set) {
        ctx.lossy(set.lossy);
        items.push(...set.items);
      }
      h = Math.max(h, vy + (set?.h ?? 0));
    }
    // Row items carry their column's x already; the row's top is added once its place is known.
    rows.push({ items, c: h });
  }
  const out: SceneItem[] = [];
  // Rule centres: the top edge of every rule sits on a dot.
  const edge = (y: number) => dot(y - w / 2) + w / 2;
  const edges = [edge(rect.y + w / 2)];
  /** Where a row ends: under its rule when framed, else at its content (no trailing pad). */
  let end = 0;
  for (const r of rows) {
    const top = edges[edges.length - 1] as number;
    const stop = s.frame ? top + w + 2 * pad + r.c + w / 2 : top + w / 2 + pad + r.c;
    if (stop - rect.y > rect.h + 1e-6) break;
    const dy = top + w / 2 + pad;
    for (const it of r.items)
      if (it.type === 'text') out.push({ ...it, baseline: it.baseline + dy });
    edges.push(edge(top + r.c + 2 * pad + w));
    end = stop;
  }
  const n = edges.length - 1;
  const kept = Math.min(n * cols, entries.length);
  if (kept < entries.length)
    ctx.fit({
      slot: s.id,
      block: 'facts',
      event: 'dropped',
      face: ctx.face,
      size: ctx.input.size,
      rows: kept,
    });
  if (n < 1 || out.length === 0) return undefined;
  const h = (s.frame ? (edges[n] as number) + w / 2 : end) - rect.y;
  // Mono prints every rule in ink; a rule in the ground's own colour would not show.
  const color = ctx.input.ink === 'mono' ? ctx.palette.ink : ctx.palette[s.ruleRole ?? 'ink'];
  const line = (x1: number, y1: number, x2: number, y2: number): SceneItem => ({
    type: 'line',
    x1,
    y1,
    x2,
    y2,
    color,
    width: w,
  });
  const x0r = dot(rect.x);
  const right = dot(rect.x + rect.w);
  const bounds = s.frame ? edges : edges.slice(1, -1);
  const lines = bounds.map((y) => line(x0r, y, right, y));
  if (cells || s.frame) {
    const span = (rect.w - w) / cols;
    // A vertical rule's left edge sits on a dot.
    const vx = (x: number) => dot(x - w / 2) + w / 2;
    const xs = s.frame
      ? [...Array(cols + 1).keys()].map((c) => vx(rect.x + w / 2 + c * span))
      : [...Array(cols - 1).keys()].map((c) => vx(rect.x + w / 2 + (c + 1) * span));
    // Rows mode has no column rules: only the frame's two sides.
    const sides = [vx(rect.x + w / 2), vx(rect.x + rect.w - w / 2)];
    const top = dot(rect.y);
    const bottom = dot(rect.y + h);
    for (const x of cells ? xs : sides) lines.push(line(x, top, x, bottom));
  }
  return { items: [...lines, ...out], h };
}
