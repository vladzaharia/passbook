/**
 * `code` (03 3.3, 3.6): a secondary QR of the org's public site. It never touches the pass's own
 * code tile: it is sized from the door symbol (at most 60 %), kept 8 mm from the tile, drawn with
 * solid black modules on a light quiet zone, and left out when the face has no room for it.
 */
import { centred, gap, type Rect } from '../box.ts';
import {
  C128_MODULES,
  C128_QUIET,
  DOT_MM,
  doorDots,
  PAPER_SYMBOL_MM,
  QR_MODULES,
  QR_QUIET,
} from '../check-types.ts';
import type { Placed } from '../frames.ts';
import { drawBarcode, orgSiteLink } from '../layout-barcode.ts';
import type { FaceCtx } from '../layout-types.ts';
import type { SlotOf } from '../schema-slots.ts';
import type { Laid } from './layout-size.ts';
import type { Block } from './schema.ts';

/** The symbol side of a second code: at least this on a card or paper (01 4.3). */
const FLOOR_MM = { card: 12, paper: 14 } as const;
const MAX_SHARE = 0.6;
const MIN_GAP_MM = 8;
const GROW = 1.4;

/** The door code's symbol and tile on this face, as the checks size them (`checkDoorCode`). */
function door(ctx: FaceCtx): { symbolMm: number; tile: Rect } | undefined {
  for (const p of ctx.slots.values()) {
    if (p.slot.type !== 'code') continue;
    const s = p.slot as SlotOf<'code'>;
    if (s.symbology === 'qr') {
      let dots = s.dots ?? doorDots(ctx.stock, ctx.twoSided);
      if (!ctx.card && s.dots === undefined)
        while (QR_MODULES * dots * DOT_MM < PAPER_SYMBOL_MM) dots++;
      const side = (QR_MODULES + 2 * QR_QUIET) * dots * DOT_MM;
      return { symbolMm: QR_MODULES * dots * DOT_MM, tile: centred(p.rect, side, side) };
    }
    const dots = s.dots ?? 3;
    const width = (C128_MODULES + 2 * C128_QUIET) * dots * DOT_MM;
    return { symbolMm: C128_MODULES * dots * DOT_MM, tile: centred(p.rect, width, p.rect.h) };
  }
  return undefined;
}

const none: Laid = {
  items: [],
  h: 0,
  base: 0,
  pt: 0,
  ellipsized: false,
  lossy: false,
  dropped: true,
};

export function layoutCode(
  ctx: FaceCtx,
  b: Extract<Block, { kind: 'code' }>,
  x: number,
  y: number,
  w: number,
): Laid | undefined {
  // A field link ships later; until then it draws nothing, and the save check refuses it.
  if (b.link !== 'org-site') return undefined;
  const slot = { id: b.id, type: 'barcode', symbology: 'qr', link: 'org-site' } as const;
  const place = (rect: Rect, dots?: number) =>
    drawBarcode(ctx, {
      slot: dots === undefined ? slot : { ...slot, dots },
      rect,
    } as unknown as Placed);
  const value = orgSiteLink(ctx.input.links?.orgSite);
  const hit = value ? ctx.input.second?.draw('qr', value) : undefined;
  if (!hit) {
    // No origin, or one that is unusable: the barcode drawer records which.
    place({ x, y, w, h: w });
    return undefined;
  }
  const floor = FLOOR_MM[ctx.card ? 'card' : 'paper'];
  const d = door(ctx);
  const cap = d ? MAX_SHARE * d.symbolMm : Number.POSITIVE_INFINITY;
  const want = b.size === 'm' ? floor * GROW : floor;
  const quiet = 2 * QR_QUIET;
  // The tile sits on the 1/300 inch grid and must stay inside the box: start at the next grid line.
  const onGrid = (v: number) => Math.ceil(v / DOT_MM - 1e-6) * DOT_MM;
  const dx = onGrid(x) - x;
  const dy = onGrid(y) - y;
  const fits = (n: number) =>
    n * hit.modules * DOT_MM <= cap + 1e-6 && dx + (hit.modules + quiet) * n * DOT_MM <= w + 1e-6;
  let n = Math.ceil(want / (hit.modules * DOT_MM) - 1e-9);
  while (n > 0 && !fits(n)) n--;
  // Below the floor the symbol no longer scans from a hand's length: leave it out.
  if (n * hit.modules * DOT_MM < floor - 1e-6) return none;
  const side = (hit.modules + quiet) * n * DOT_MM;
  const rect = { x: x + dx, y: y + dy, w: side, h: side };
  if (d && gap(rect, d.tile) < MIN_GAP_MM - 1e-6) return none;
  const drawn = place(rect, n);
  if (!drawn) return none;
  return { items: drawn.items, h: dy + side, base: 0, pt: 0, ellipsized: false, lossy: false };
}
