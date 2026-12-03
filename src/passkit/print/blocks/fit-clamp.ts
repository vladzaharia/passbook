/**
 * The last resort for a `keep` block that no region of the face can hold (03 3.5 step 7): a list or
 * columns block is cut under its usual fewest, down to the "+n more" row, to the room one cell has
 * left. Anything else is not drawn. Nothing is ever drawn outside its box.
 */
import type { RegionPlan } from './compile.ts';
import type { Effort, Lay } from './fit-cache.ts';
import type { Laid } from './layout-size.ts';
import { REGION_TOL_MM } from './regions.ts';
import type { Block } from './schema.ts';

export interface Squeezed {
  cell: number;
  y: number;
  laid: Laid;
}

/** `l` is the block at its usual fewest; it began at `startY` in cell `startCell`, and no cell held it. */
export function squeeze(
  lay: Lay,
  plan: RegionPlan,
  b: Block,
  l: Laid,
  e: Effort,
  startCell: number,
  startY: number,
): Squeezed | undefined {
  const c = l.cuts;
  if (!c || (b.kind !== 'list' && b.kind !== 'columns')) return undefined;
  // A columns block always keeps one pair; a list may be the "+n more" row alone.
  const lowest = b.kind === 'columns' ? 1 : 0;
  for (let k = startCell; k < plan.cells.length; k++) {
    const cell = plan.cells[k];
    if (!cell) break;
    const y = k === startCell ? startY : cell.rect.y;
    for (let n = Math.min(c.shown, c.min) - 1; n >= lowest; n--) {
      const laid = lay(b, cell, y, { ...e, show: new Map(e.show).set(b.id, n) });
      if (laid && y + laid.h <= cell.rect.y + cell.rect.h + REGION_TOL_MM)
        return { cell: k, y, laid };
    }
  }
  return undefined;
}
