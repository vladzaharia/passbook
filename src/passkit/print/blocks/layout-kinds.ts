/** `spacer`, `list` and `chips` set on the type scale (03 3.3). Each returns undefined when it binds nothing. */
import { PAPER_COPY } from '../../../shared/copy/print.ts';
import { cellItems } from '../layout-state.ts';
import { setText } from '../layout-text.ts';
import { type FaceCtx, LEADING, PT } from '../layout-types.ts';
import { fontRuns, textWidth, wrapText } from '../measure.ts';
import { textColour } from '../palette.ts';
import type { SceneItem } from '../scene.ts';
import { type Laid, sizeAt } from './layout-size.ts';
import type { Block } from './schema.ts';
import { evalBlockText } from './scope.ts';

type Of<K extends Block['kind']> = Extract<Block, { kind: K }>;
const BIG = 1000;
const CHIP_PAD_X = 1.5;
const CHIP_PAD_Y = 0.6;
const CHIP_GAP = 1;
const ROW_GAP = 0.6;
const COL_GAP = 3;
const SPACER_MM = {
  card: { s: 1.5, m: 3, l: 5 },
  paper: { s: 2.5, m: 5, l: 8 },
} as const;

export function layoutSpacer(ctx: FaceCtx, b: Of<'spacer'>): Laid {
  const h = SPACER_MM[ctx.card ? 'card' : 'paper'][b.height ?? 'm'];
  return { items: [], h, base: 0, pt: 0, ellipsized: false, lossy: false, quiet: true };
}

const entriesFor = (ctx: FaceCtx, b: Of<'list'>): string[] => {
  if (b.lines) return b.lines.map((l) => evalBlockText(l, ctx.input.content)).filter(Boolean);
  const raw = ctx.input.content.roles[b.role ?? ''];
  const all = raw === undefined ? [] : typeof raw === 'string' ? [raw] : [...raw];
  return all.map((e) => e.split('\t').join(' ').trim()).filter(Boolean);
};

export function layoutList(
  ctx: FaceCtx,
  b: Of<'list'>,
  x: number,
  y: number,
  w: number,
  level: number,
  oneLine: boolean,
): Laid | undefined {
  const all = entriesFor(ctx, b);
  if (all.length === 0) return undefined;
  const { base, pt } = sizeAt(ctx, b.size ?? 's', level);
  const mm = pt * PT;
  const cols = b.columns ?? 1;
  const style = b.style ?? 'bullet';
  const cut = b.max !== undefined && all.length > b.max;
  const shown = b.max === undefined ? all : all.slice(0, b.max);
  const gutter = style === 'plain' ? 0 : style === 'number' ? mm * 1.8 : mm * 1.1;
  const cw = (w - COL_GAP * (cols - 1)) / cols;
  const lines = oneLine || cols === 2 ? 1 : 2;
  const items: SceneItem[] = [];
  let ellipsized = false;
  let lossy = false;
  let cy = y;
  const text = (s: string, tx: number, ty: number, tw: number, bold: boolean, n: number) => {
    const set = setText({
      key: bold ? 'bold' : 'regular',
      text: s,
      rect: { x: tx, y: ty, w: tw, h: BIG },
      size: [pt, pt],
      lines: n,
      align: 'left',
      colour: (p) => textColour(ctx.palette, 'ink', p),
    });
    if (!set) return 0;
    items.push(...set.items);
    lossy ||= set.lossy;
    if (wrapText(bold ? 'bold' : 'regular', s, mm, tw, 0).length > n) ellipsized = true;
    return set.h;
  };
  if (b.title) cy += text(b.title, x, cy, w, true, 1) + ROW_GAP;
  const rows = [...shown.entries()].reduce<number[][]>((acc, [i]) => {
    if (i % cols === 0) acc.push([]);
    acc.at(-1)?.push(i);
    return acc;
  }, []);
  for (const row of rows) {
    let rowH = 0;
    for (const [c, i] of row.entries()) {
      const tx = x + c * (cw + COL_GAP);
      const mark = { x: tx, y: cy + mm * 0.25, w: mm * 0.6, h: mm * 0.6 };
      if (style === 'bullet')
        items.push({
          type: 'rect',
          ...mark,
          y: mark.y + mm * 0.1,
          fill: ctx.palette.ink,
          radius: mm * 0.3,
        });
      else if (style === 'check')
        items.push(...cellItems(ctx, mark, 'on', undefined, { stroke: 'ink' }, 0.3));
      else if (style === 'number') text(`${i + 1}.`, tx, cy, gutter, false, 1);
      rowH = Math.max(rowH, text(shown[i] ?? '', tx + gutter, cy, cw - gutter, false, lines));
    }
    cy += rowH + ROW_GAP;
  }
  if (cut)
    cy += text(PAPER_COPY.more(all.length - shown.length), x + gutter, cy, w - gutter, false, 1);
  else cy -= ROW_GAP;
  if (items.length === 0) return undefined;
  return { items, h: cy - y, base, pt, ellipsized, lossy };
}

export function layoutChips(
  ctx: FaceCtx,
  b: Of<'chips'>,
  x: number,
  y: number,
  w: number,
  level: number,
): Laid | undefined {
  const labels = b.items.map((t) => evalBlockText(t, ctx.input.content)).filter(Boolean);
  if (labels.length === 0) return undefined;
  const { base, pt } = sizeAt(ctx, b.size ?? 's', level);
  const mm = pt * PT;
  const h = mm * LEADING + 2 * CHIP_PAD_Y;
  const items: SceneItem[] = [];
  let lossy = false;
  let cx = 0;
  let cy = 0;
  for (const label of labels) {
    const { runs, lossy: l } = fontRuns('medium', label);
    const cwid = Math.min(textWidth(runs, mm) + 2 * CHIP_PAD_X, w);
    if (cx > 0 && cx + cwid > w + 1e-6) {
      cx = 0;
      cy += h + CHIP_GAP;
    }
    const rect = { x: x + cx, y: y + cy, w: cwid, h };
    items.push(...cellItems(ctx, rect, 'on', undefined, { stroke: 'ink' }, 1));
    const set = setText({
      key: 'medium',
      text: label,
      rect: { x: rect.x + CHIP_PAD_X, y: rect.y, w: cwid - 2 * CHIP_PAD_X, h },
      size: [pt, pt],
      lines: 1,
      align: 'center',
      valign: 'middle',
      colour: (p) => textColour(ctx.palette, 'ink', p),
    });
    if (set) {
      items.push(...set.items);
      lossy ||= l || set.lossy;
    }
    cx += cwid + CHIP_GAP;
  }
  return { items, h: cy + h, base, pt, ellipsized: false, lossy };
}
