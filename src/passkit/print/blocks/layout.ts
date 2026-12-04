/** One block set on the type scale (03 3.3, 3.6): rows and items for `heading`, `note`, `field` and `divider`. */
import { LABEL_PT, labelRole, setText } from '../layout-text.ts';
import { type FaceCtx, PT } from '../layout-types.ts';
import type { FontKey } from '../measure.ts';
import { wrapText } from '../measure.ts';
import { textColour } from '../palette.ts';
import type { SceneItem } from '../scene.ts';
import type { Colour } from '../schema-base.ts';
import { layoutCode } from './layout-code.ts';
import {
  layoutChips,
  layoutColumns,
  layoutList,
  layoutSpacer,
  layoutTerms,
} from './layout-kinds.ts';
import { layoutImage, layoutLogo } from './layout-media.ts';
import { type Laid, sizeAt } from './layout-size.ts';
import type { Block } from './schema.ts';
import { evalBlockText } from './scope.ts';

const DEFAULT_SIZE = { heading: 'l', note: 's', field: 's' } as const;
const BIG = 1000;
const PAD = 0.8;
const DIVIDER_H = 1.5;
const PIECE_GAP = 0.4;
const NOTE_LINES = 4;
const FIELD_LINES = 2;

/** The block at `y`: undefined when it binds nothing, so an empty note leaves no gap. */
export function layoutBlock(
  ctx: FaceCtx,
  b: Block,
  x: number,
  y: number,
  w: number,
  level: number,
  oneLine: boolean,
  show?: number,
): Laid | undefined {
  if (b.kind === 'spacer') return layoutSpacer(ctx, b);
  if (b.kind === 'list') return layoutList(ctx, b, x, y, w, level, oneLine, show);
  if (b.kind === 'columns') return layoutColumns(ctx, b, x, y, w, level, oneLine, show);
  if (b.kind === 'terms') return layoutTerms(ctx, b, x, y, w, show);
  if (b.kind === 'chips') return layoutChips(ctx, b, x, y, w, level);
  if (b.kind === 'logo') return layoutLogo(ctx, b, x, y, w, level);
  if (b.kind === 'code') return layoutCode(ctx, b, x, y, w);
  if (b.kind === 'image') return layoutImage(ctx, b, x, y, w, level);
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
  const { base, pt } = sizeAt(ctx, b.size ?? DEFAULT_SIZE[b.kind], level);
  const emphasis = b.kind === 'heading' ? 'strong' : (b.emphasis ?? 'plain');
  const band = emphasis === 'band';
  const pad = band ? PAD : 0;
  // 03 3.11: in mono a band is white with a 0.4 mm ink outline, its text ink; an accent is ink bold.
  const role: Colour = band && !ctx.mono ? 'fg' : emphasis === 'accent' ? 'accent' : 'ink';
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
    const lr = band && !ctx.mono ? 'fg' : labelRole(ctx, { x, y, w, h: 1 });
    put('bold', b.label.toUpperCase(), lp, 1, lr, 0.08);
    put(key, text, pt, oneLine ? 1 : FIELD_LINES, role);
  } else if (b.kind === 'note') {
    if (b.title) put('bold', b.title, pt, 1, role);
    put(key, text, pt, oneLine ? 1 : (b.lines ?? NOTE_LINES), role);
  } else put(key, text, pt, 1, role);
  if (items.length === 0) return undefined;
  const h = cy - y + pad;
  if (band)
    items.unshift({
      type: 'rect',
      x,
      y,
      w,
      h,
      fill: ctx.mono ? ctx.palette.paper : ctx.palette.accent,
      radius: 0.8,
      ...(ctx.mono ? { stroke: { width: 0.4, role: ctx.palette.ink } } : {}),
    });
  return { items, h, base, pt, ellipsized, lossy };
}
