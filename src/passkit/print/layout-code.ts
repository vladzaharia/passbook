/** The door code and the typed print code (01 2.7, 02 1.4). */

import { PRINT_LABELS, printCodeRows } from '../../shared/copy/print.ts';
import { DEMO_PRINT_CODE } from '../../shared/print-code.ts';
import { PRINT_CODE_GAP, pickCodePerRow } from '../../shared/print-code-layout.ts';
import { centred, type Rect } from './box.ts';
import {
  C128_DOTS,
  C128_QUIET,
  DOT_MM,
  doorDots,
  PAPER_SYMBOL_MM,
  QR_QUIET,
  type StockClass,
  TYPED_PAPER_STEP,
  TYPED_PT,
} from './check-types.ts';
import type { Placed } from './frames.ts';
import { guard } from './guard.ts';
import { groundIssuesAt } from './layout-ground.ts';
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

/**
 * The tile of the door code when its ground is the design's own (`well`, `none`), else undefined.
 * Falls back to the plate, and says why, when the shared ground rule finds a problem on the
 * laid-out face (custom colours, hidden cover, Code 128 included).
 */
export function groundTile(ctx: FaceCtx, only?: Placed): Rect | undefined {
  for (const p of only ? [only] : ctx.slots.values()) {
    const s = p.slot;
    if (s.type !== 'code' || !s.ground || s.ground === 'plate') continue;
    if (guard(ctx.input.code.value, ctx.input.credentials, 'code') === undefined) return undefined;
    const g = codeGeometry(ctx, p, ctx.input.code.draw(s.symbology).modules);
    const problems = groundIssuesAt(ctx, p, g.tile, g.module);
    if (problems.length > 0) {
      ctx.fallback(s.id, problems);
      return undefined;
    }
    return g.tile;
  }
  return undefined;
}

/**
 * The door code: a plain paper tile with the symbol on it, drawn above everything on the face. With
 * `ground` `well` or `none` there is no tile: only the dark modules draw, on the design's ground.
 */
export const drawCode: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'code'>;
  if (guard(ctx.input.code.value, ctx.input.credentials, 'code') === undefined) {
    ctx.blank(s.id);
    return undefined;
  }
  const { drawing, modules } = ctx.input.code.draw(s.symbology);
  const g = codeGeometry(ctx, p, modules);
  if (groundTile(ctx, p))
    return {
      items: [],
      h: p.rect.h,
      top: [{ type: 'code', ...g.symbol, drawing, module: g.module, role: 'door', clear: true }],
    };
  return {
    items: [],
    h: p.rect.h,
    top: [
      { type: 'rect', ...g.tile, fill: PAPER },
      { type: 'code', ...g.symbol, drawing, module: g.module, role: 'door' },
    ],
  };
};

const TRACK = 0.04;
const PITCH = 1.3;

const groupWidth = (g: string, mm: number) => textWidth(fontRuns('mono', g).runs, mm, TRACK * mm);
/** One group gap: the shared number of character widths, one mono advance with its tracking each. */
const gapOf = (mm: number) => PRINT_CODE_GAP * groupWidth('M', mm);
const rowWidth = (row: string, mm: number) => {
  const gs = row.split(' ');
  return gs.reduce((n, g) => n + groupWidth(g, mm), 0) + gapOf(mm) * (gs.length - 1);
};

/** Largest step from `max` down to `floor` at which every row fits `w` and the block fits `h`. */
function typedFit(
  code: string,
  perRow: number,
  w: number,
  h: number,
  max: number,
  floor: number,
  paper: boolean,
) {
  const steps = paper
    ? Array.from(
        { length: Math.floor((max - floor) / TYPED_PAPER_STEP + 1e-9) + 1 },
        (_, i) => max - i * TYPED_PAPER_STEP,
      )
    : (STEPS as readonly number[]).filter((s) => s <= max && s >= floor).reverse();
  const rows = printCodeRows(code, perRow);
  for (const pt of steps) {
    const mm = pt * PT;
    const blockH = (rows.length - 1) * PITCH * mm + mm;
    if (blockH <= h + 1e-9 && rows.every((r) => rowWidth(r, mm) <= w + 1e-9)) return { pt, rows };
  }
  return undefined;
}

const SAMPLE = DEMO_PRINT_CODE;

/** The smallest box that holds the label and `8 / perRow` rows of `perRow` groups at the floor. */
export function typedNeed(stock: StockClass, perRow: 4 | 2 = 4): { w: number; h: number } {
  const mm = TYPED_PT[stock] * PT;
  const [row = ''] = printCodeRows(SAMPLE, perRow);
  const rows = 8 / perRow;
  return {
    w: rowWidth(row, mm),
    h: LABEL_PT[stock] * PT + LABEL_GAP[stock] + (rows - 1) * PITCH * mm + mm,
  };
}

/**
 * The typed print code under its label `Pass code`, never under the stock's size (02 1.1): two rows
 * of four groups, four rows of two when that does not fit at the floor, one row of eight only when
 * the box cannot take two rows (shared chooser). Groups never wrap greedily; when nothing fits the
 * 4 x 2 block is kept at the floor and the design check reports it.
 */
export const drawTyped: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'typed'>;
  const value = guard(ctx.input.code.value, ctx.input.credentials, 'typed');
  if (!value) {
    ctx.blank(s.id);
    return undefined;
  }
  const code = value.replace(/\s+/g, '');
  // Locked (01 4.2): one word for the code on every print, so no override applies.
  // The rows share one left edge and the label sits on it: never a centred label over a left-set code.
  const label = setLabel(ctx, PRINT_LABELS['pass-code'] ?? '', p.rect, 'left');
  const labelH = label ? label.h + LABEL_GAP[ctx.stock] : 0;
  const room = p.rect.h - labelH;
  const floor = TYPED_PT[ctx.stock];
  const size = Math.max(s.size, floor);
  const perRow = pickCodePerRow(
    (n) => typedFit(code, n, p.rect.w, room, size, floor, !ctx.card) !== undefined,
  );
  const fit = typedFit(code, perRow, p.rect.w, room, size, floor, !ctx.card) ?? {
    pt: floor,
    rows: printCodeRows(code, perRow),
  };
  if (!ctx.card && perRow !== 4)
    ctx.fit({
      slot: s.id,
      block: 'typed',
      event: 'shrunk',
      face: ctx.face,
      size: ctx.input.size,
      pt: fit.pt,
      rows: fit.rows.length,
    });
  const mm = fit.pt * PT;
  const rowsH = (fit.rows.length - 1) * PITCH * mm + mm;
  // Spare height in the box widens the label gap (up to double) so the label never crowds the code.
  const lift = label ? Math.min(LABEL_GAP[ctx.stock], Math.max(0, p.rect.h - labelH - rowsH)) : 0;
  const gap = LABEL_GAP[ctx.stock] + lift;
  const blockH = (label ? label.h + gap : 0) + rowsH;
  const top = p.rect.y + Math.max(0, (p.rect.h - blockH) / 2);
  // Left-set on the box edge, the edge the text blocks below share.
  const left = p.rect.x;
  const items: SceneItem[] = [];
  if (label)
    for (const t of label.items)
      items.push({ ...t, x: left + (t.x - p.rect.x), baseline: t.baseline - p.rect.y + top });
  fit.rows.forEach((row, i) => {
    let x = left;
    for (const g of row.split(' ')) {
      const { runs } = fontRuns('mono', g);
      const width = textWidth(runs, mm, TRACK * mm);
      const text: SceneText = {
        type: 'text',
        x,
        baseline: top + (label ? label.h + gap : 0) + i * PITCH * mm + ASCENT * mm,
        width,
        size: mm,
        color: INK,
        letterSpacing: TRACK * mm,
        runs,
      };
      items.push(text);
      x += width + gapOf(mm);
    }
  });
  return { items, h: blockH };
};
