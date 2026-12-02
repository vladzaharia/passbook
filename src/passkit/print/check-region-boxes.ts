/** Region boxes against the locked zone and the keep-outs (03 3.6): code tile, typed, meta, credit, safe margin, punch. */

import { REGION_FLOOR_MM } from './blocks/regions.ts';
import { inset, inside, overlaps, type Rect } from './box.ts';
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
  for (const { p, rect, i } of all) {
    const s = p.slot as SlotOf<'region'>;
    const where = at(face, `${s.id}[${i}]`);
    const add = (code: string, detail: string) => issues.push({ code, at: where, detail });
    const w = Math.max(floor.w, s.minW ?? 0);
    const h = Math.max(floor.h, s.minH ?? 0);
    if (rect.w < w - 1e-6 || rect.h < h - 1e-6)
      add('PRINT_REGION_MIN', `${rect.w.toFixed(1)} × ${rect.h.toFixed(1)} mm, needs ${w} × ${h}`);
    if (!inside(rect, safe)) add('PRINT_REGION_KEEPOUT', 'crosses the safe margin');
    if (punch && overlaps(rect, PUNCH_KEEP_OUT[format as keyof typeof PUNCH_KEEP_OUT]))
      add('PRINT_REGION_KEEPOUT', 'enters the lanyard keep-out');
    if (locked.some((z) => overlaps(rect, z)))
      add(
        'PRINT_REGION_LOCKED',
        'overlaps the code, its quiet zone, or the typed, meta or credit slot',
      );
    for (const o of all)
      if (o.p !== p && o.p.order > p.order && overlaps(rect, o.rect))
        add('PRINT_REGION_OVERLAP', `overlaps ${(o.p.slot as SlotOf<'region'>).id}[${o.i}]`);
  }
}
