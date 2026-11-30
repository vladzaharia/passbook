/** The door code and the typed print code (01 2.7, 02 1.4). */
import { groupPrintCode, PRINT_LABELS } from '../../shared/copy/print.ts';
import { centred, type Rect } from './box.ts';
import {
  C128_DOTS,
  C128_QUIET,
  DOT_MM,
  doorDots,
  PAPER_SYMBOL_MM,
  QR_QUIET,
  type StockClass,
  TYPED_PT,
} from './check-types.ts';
import type { Placed } from './frames.ts';
import { guard } from './guard.ts';
import { LABEL_GAP, LABEL_PT, setLabel } from './layout-text.ts';
import { ASCENT, type Draw, type FaceCtx, PT } from './layout-types.ts';
import { fontRuns, textWidth } from './measure.ts';
import { INK, PAPER } from './palette.ts';
import type { SceneItem, SceneText } from './scene.ts';
import { STEPS } from './schema-base.ts';
import type { SlotOf } from './schema-slots.ts';

const snap = (mm: number) => Math.round(mm / DOT_MM) * DOT_MM;

export interface CodeGeometry {
  /** The paper tile, quiet zone included: nothing may draw over it. */
  tile: Rect;
  symbol: Rect;
  module: number;
}

/** Module size from the stock's floor (02 1.4); the tile is centred in the box on the dot grid. */
export function codeGeometry(ctx: FaceCtx, p: Placed, modules: number): CodeGeometry {
  const s = p.slot as SlotOf<'code'>;
  if (s.symbology === 'qr') {
    let dots = s.dots ?? doorDots(ctx.stock, ctx.twoSided);
    if (!ctx.card && s.dots === undefined) while (modules * dots * DOT_MM < PAPER_SYMBOL_MM) dots++;
    const module = dots * DOT_MM;
    const side = (modules + 2 * QR_QUIET) * module;
    const c = centred(p.rect, side, side);
    const tile = { ...c, x: snap(c.x), y: snap(c.y) };
    const quiet = QR_QUIET * module;
    return {
      tile,
      symbol: { x: tile.x + quiet, y: tile.y + quiet, w: modules * module, h: modules * module },
      module,
    };
  }
  const module = (s.dots ?? C128_DOTS) * DOT_MM;
  const c = centred(p.rect, (modules + 2 * C128_QUIET) * module, p.rect.h);
  const tile = { ...c, x: snap(c.x) };
  return {
    tile,
    symbol: { x: tile.x + C128_QUIET * module, y: tile.y, w: modules * module, h: tile.h },
    module,
  };
}

/** The door code: a plain paper tile with the symbol on it, drawn above everything on the face. */
export const drawCode: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'code'>;
  if (guard(ctx.input.code.value, ctx.input.credentials, 'code') === undefined) {
    ctx.blank(s.id);
    return undefined;
  }
  const { drawing, modules } = ctx.input.code.draw(s.symbology);
  const g = codeGeometry(ctx, p, modules);
  return {
    items: [],
    h: p.rect.h,
    top: [
      { type: 'rect', ...g.tile, fill: PAPER },
      { type: 'code', ...g.symbol, drawing, module: g.module, role: 'door' },
    ],
  };
};

/** Typed-code rows: groups break only between groups, never with an ellipsis (02 1.4). */
export function typedRows(groups: string[], perRow: number): string[] {
  const rows: string[] = [];
  for (let i = 0; i < groups.length; i += perRow) rows.push(groups.slice(i, i + perRow).join(' '));
  return rows;
}

const TRACK = 0.04;
const PITCH = 1.3;

const rowWidth = (row: string, mm: number) => textWidth(fontRuns('mono', row).runs, mm, TRACK * mm);

/** Largest step from `max` down to `floor` at which every row fits `w` and the block fits `h`. */
function typedFit(
  groups: string[],
  perRow: number,
  w: number,
  h: number,
  max: number,
  floor: number,
) {
  const steps = (STEPS as readonly number[]).filter((s) => s <= max && s >= floor).reverse();
  const rows = typedRows(groups, perRow);
  for (const pt of steps) {
    const mm = pt * PT;
    const blockH = (rows.length - 1) * PITCH * mm + mm;
    if (blockH <= h + 1e-9 && rows.every((r) => rowWidth(r, mm) <= w + 1e-9)) return { pt, rows };
  }
  return undefined;
}

/** A print code's length: `P` plus 26 base32 characters (02 1.4). */
const SAMPLE = `P${'A'.repeat(26)}`;

/** The smallest box that holds the label and two rows (four groups, then the rest) at the floor. */
export function typedNeed(stock: StockClass): { w: number; h: number } {
  const mm = TYPED_PT[stock] * PT;
  const [row = ''] = typedRows(groupPrintCode(SAMPLE).split(' '), 4);
  return { w: rowWidth(row, mm), h: LABEL_PT[stock] * PT + LABEL_GAP[stock] + PITCH * mm + mm };
}

/** The rows at the floor when the planned split does not fit: as many groups per row as fit. */
function greedy(groups: string[], w: number, mm: number): string[] {
  const rows: string[] = [];
  for (const g of groups) {
    const last = rows.at(-1);
    if (last !== undefined && rowWidth(`${last} ${g}`, mm) <= w + 1e-9)
      rows[rows.length - 1] = `${last} ${g}`;
    else rows.push(g);
  }
  return rows;
}

/**
 * The typed print code under its label `Pass code`, never under the stock's size (02 1.1): card and
 * strip in two rows (4 groups, then the rest); half and page in one row when the slot asks for one
 * and it fits at the slot's size, otherwise two rows.
 */
export const drawTyped: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'typed'>;
  const value = guard(ctx.input.code.value, ctx.input.credentials, 'typed');
  if (!value) {
    ctx.blank(s.id);
    return undefined;
  }
  const groups = groupPrintCode(value.replace(/\s+/g, '')).split(' ');
  // Locked (01 4.2): one word for the code on every print, so no override applies.
  const label = setLabel(ctx, PRINT_LABELS['pass-code'] ?? '', p.rect, 'center');
  const labelH = label ? label.h + LABEL_GAP[ctx.stock] : 0;
  const room = p.rect.h - labelH;
  const floor = TYPED_PT[ctx.stock];
  const size = Math.max(s.size, floor);
  const wide = (ctx.stock === 'half' || ctx.stock === 'page') && s.lines === 1;
  const one = wide ? typedFit(groups, groups.length, p.rect.w, room, size, size) : undefined;
  const fit = one ??
    typedFit(groups, 4, p.rect.w, room, size, floor) ?? {
      pt: floor,
      rows: greedy(groups, p.rect.w, floor * PT),
    };
  const mm = fit.pt * PT;
  const blockH = labelH + (fit.rows.length - 1) * PITCH * mm + mm;
  const top = p.rect.y + Math.max(0, (p.rect.h - blockH) / 2);
  const items: SceneItem[] = [];
  if (label)
    for (const t of label.items) items.push({ ...t, baseline: t.baseline - p.rect.y + top });
  fit.rows.forEach((row, i) => {
    const { runs } = fontRuns('mono', row);
    const width = textWidth(runs, mm, TRACK * mm);
    const text: SceneText = {
      type: 'text',
      x: p.rect.x + (p.rect.w - width) / 2,
      baseline: top + labelH + i * PITCH * mm + ASCENT * mm,
      width,
      size: mm,
      color: INK,
      letterSpacing: TRACK * mm,
      runs,
    };
    items.push(text);
  });
  return { items, h: blockH };
};
