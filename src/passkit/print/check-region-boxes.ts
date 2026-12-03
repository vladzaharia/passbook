/** Region boxes against the locked zone and the keep-outs (03 3.6): code tile, typed, meta, credit, safe margin, punch. */

import { REGION_FLOOR_MM, REGION_TOL_MM as TOL } from './blocks/regions.ts';
import { inset, type Rect } from './box.ts';
import type { DoorCode } from './check-code.ts';
import {
  at,
  type PlacedFace,
  type PrintIssue,
  PUNCH_KEEP_OUT,
  SAFE_MARGIN_MM,
} from './check-types.ts';
import type { SlotOf } from './schema-slots.ts';

/** 02 1.3: nothing within 1.5 mm of a QR's quiet zone. */
const TILE_CLEAR_MM = 1.5;
const LOCKED = new Set(['code', 'typed', 'meta', 'credit']);

const grow = (r: Rect, by: number): Rect => inset(r, -by);

/** Two boxes overlap when they share more than the tolerance on both axes: touching edges do not. */
const overlapsTol = (a: Rect, b: Rect): boolean =>
  a.x + a.w - b.x > TOL && b.x + b.w - a.x > TOL && a.y + a.h - b.y > TOL && b.y + b.h - a.y > TOL;

const insideTol = (r: Rect, outer: Rect): boolean =>
  r.x >= outer.x - TOL &&
  r.y >= outer.y - TOL &&
  r.x + r.w <= outer.x + outer.w + TOL &&
  r.y + r.h <= outer.y + outer.h + TOL;

export function checkRegionBoxes(
  face: PlacedFace,
  door: DoorCode | undefined,
  issues: PrintIssue[],
): void {
  const regions = face.placed.filter((p) => p.slot.type === 'region' && p.boxes);
  if (regions.length === 0) return;
  const safe = inset(face.page, SAFE_MARGIN_MM[face.stock]);
  const { format } = face.ref;
  const punch =
    (format === 'card-landscape' || format === 'card-portrait') &&
    (face.ref.frame.punch ?? face.design.punch) === true;
  const locked = face.placed.filter((p) => LOCKED.has(p.slot.type)).map((p) => p.rect);
  if (door) locked.push(grow(door.tile, TILE_CLEAR_MM));
  const floor = REGION_FLOOR_MM[face.stock === 'card' ? 'card' : 'paper'];
  const all = regions.flatMap((p) => (p.boxes ?? []).map((rect, i) => ({ p, rect, i })));
  all.forEach(({ p, rect, i }, n) => {
    const s = p.slot as SlotOf<'region'>;
    const add = (code: string, detail: string) =>
      issues.push({ code, at: at(face, `${s.id}[${i}]`), detail });
    const w = Math.max(floor.w, s.minW ?? 0);
    const h = Math.max(floor.h, s.minH ?? 0);
    if (rect.w < w - TOL || rect.h < h - TOL)
      add('PRINT_REGION_MIN', `${rect.w.toFixed(1)} × ${rect.h.toFixed(1)} mm, needs ${w} × ${h}`);
    if (!insideTol(rect, safe)) add('PRINT_REGION_KEEPOUT', 'crosses the safe margin');
    if (punch && overlapsTol(rect, PUNCH_KEEP_OUT[format as keyof typeof PUNCH_KEEP_OUT]))
      add('PRINT_REGION_KEEPOUT', 'enters the lanyard keep-out');
    if (locked.some((z) => overlapsTol(rect, z)))
      add(
        'PRINT_REGION_LOCKED',
        'overlaps the code, its quiet zone, or the typed, meta or credit slot',
      );
    // every pair once, in slot order then box order, boxes of one slot included
    for (const o of all.slice(n + 1))
      if (overlapsTol(rect, o.rect))
        add('PRINT_REGION_OVERLAP', `overlaps ${(o.p.slot as SlotOf<'region'>).id}[${o.i}]`);
  });
}
