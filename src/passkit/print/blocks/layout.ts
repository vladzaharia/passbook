/** One block set on the type scale (03 3.3, 3.6): rows and items for `heading`, `note`, `field` and `divider`. */
import { LABEL_PT, labelRole, setText } from '../layout-text.ts';
import { type FaceCtx, PT } from '../layout-types.ts';
import type { FontKey } from '../measure.ts';
import { wrapText } from '../measure.ts';
import { textColour } from '../palette.ts';
import type { SceneItem } from '../scene.ts';
import { type Colour, STEPS } from '../schema-base.ts';
import type { Block, BlockSize } from './schema.ts';
import { evalBlockText } from './scope.ts';

const SIZE_PT: Record<'card' | 'paper', Record<BlockSize, number>> = {
  card: { xs: 6, s: 6, m: 7, l: 8, xl: 10 },
  paper: { xs: 7, s: 8, m: 10, l: 13, xl: 17 },
};
const DEFAULT_SIZE = { heading: 'l', note: 's', field: 's' } as const;
/** Fitting steps a block's size down at most this far (03 3.6). */
export const MAX_SHRINK = 2;
const BIG = 1000;
const PAD = 0.8;
const DIVIDER_H = 1.5;
const PIECE_GAP = 0.4;
const NOTE_LINES = 4;
const FIELD_LINES = 2;

export const floorPt = (ctx: FaceCtx): number => (ctx.card ? 6 : 7);

/** The size the block was set to, and the size after `level` steps down, never under the floor. */
function sizes(ctx: FaceCtx, b: Exclude<Block, { kind: 'divider' }>, level: number) {
  const base = SIZE_PT[ctx.card ? 'card' : 'paper'][b.size ?? DEFAULT_SIZE[b.kind]];
  const at = (STEPS as readonly number[]).indexOf(base);
  const pt = Math.max(floorPt(ctx), STEPS[Math.max(0, at - level)] ?? base);
  return { base, pt: Math.min(base, pt) };
}

export interface Laid {
  items: SceneItem[];
  h: number;
  base: number;
  pt: number;
  ellipsized: boolean;
  lossy: boolean;
}

/** The block at `y`: undefined when it binds nothing, so an empty note leaves no gap. */
export function layoutBlock(
  ctx: FaceCtx,
  b: Block,
  x: number,
  y: number,
  w: number,
  level: number,
  oneLine: boolean,
): Laid | undefined {
  if (b.kind === 'divider') {
    const items: SceneItem[] = [
      {
        type: 'line',
        x1: x,
        y1: y + DIVIDER_H / 2,
        x2: x + w,
        y2: y + DIVIDER_H / 2,
        color: ctx.palette.ink,
        width: b.weight === 2 ? 0.4 : 0.2,
      },
    ];
    return { items, h: DIVIDER_H, base: 0, pt: 0, ellipsized: false, lossy: false };
  }
  const text = evalBlockText(b.text, ctx.input.content);
  if (!text) return undefined;
  const { base, pt } = sizes(ctx, b, level);
  const emphasis = b.kind === 'heading' ? 'strong' : (b.emphasis ?? 'plain');
  const band = emphasis === 'band';
  const pad = band ? PAD : 0;
  const role: Colour = band ? 'fg' : emphasis === 'accent' ? 'accent' : 'ink';
  const key: FontKey =
    b.kind === 'heading' ? 'semibold' : emphasis === 'plain' ? 'regular' : 'bold';
  const align = b.kind === 'field' ? 'left' : (b.align ?? 'left');
  const inner = w - 2 * pad;
  const items: SceneItem[] = [];
  let cy = y + pad;
  let ellipsized = false;
  let lossy = false;
  const put = (k: FontKey, t: string, size: number, lines: number, r: Colour, ls = 0) => {
    if (cy > y + pad) cy += PIECE_GAP;
    const set = setText({
      key: k,
      text: t,
      rect: { x: x + pad, y: cy, w: inner, h: BIG },
      size: [size, size],
      lines,
      ls,
      align,
      colour: (p) => textColour(ctx.palette, r, p),
    });
    if (!set) return;
    items.push(...set.items);
    cy += set.h;
    lossy ||= set.lossy;
    const mm = size * PT;
    if (wrapText(k, t.replace(/\s+/g, ' ').trim(), mm, inner, ls * mm).length > lines)
      ellipsized = true;
  };
  if (b.kind === 'field') {
    const lp = LABEL_PT[ctx.stock];
    const lr = band ? 'fg' : labelRole(ctx, { x, y, w, h: 1 });
    put('bold', b.label.toUpperCase(), lp, 1, lr, 0.08);
    put(key, text, pt, oneLine ? 1 : FIELD_LINES, role);
  } else if (b.kind === 'note') {
    if (b.title) put('bold', b.title, pt, 1, role);
    put(key, text, pt, oneLine ? 1 : (b.lines ?? NOTE_LINES), role);
  } else put(key, text, pt, 1, role);
  if (items.length === 0) return undefined;
  const h = cy - y + pad;
  if (band) items.unshift({ type: 'rect', x, y, w, h, fill: ctx.palette.accent, radius: 0.8 });
  return { items, h, base, pt, ellipsized, lossy };
}
