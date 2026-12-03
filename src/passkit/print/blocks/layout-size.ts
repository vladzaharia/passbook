/** Block sizes on the type scale (03 3.3, 3.6): tokens to points, and the steps fitting takes down. */
import type { FaceCtx } from '../layout-types.ts';
import type { SceneItem } from '../scene.ts';
import { STEPS } from '../schema-base.ts';
import type { BlockSize } from './limits.ts';

export const SIZE_PT: Record<'card' | 'paper', Record<BlockSize, number>> = {
  card: { xs: 6, s: 6, m: 7, l: 8, xl: 10 },
  paper: { xs: 7, s: 8, m: 10, l: 13, xl: 17 },
};
const OFFSET: Record<BlockSize, number> = { xs: -2, s: -1, m: 0, l: 1, xl: 2 };
/** Fitting steps a block's size down at most this far (03 3.6). */
export const MAX_SHRINK = 2;
export const floorPt = (ctx: FaceCtx): number => (ctx.card ? 6 : 7);

/** The size the block was set to, and the size after `level` steps down, never under the floor. */
export function sizeAt(ctx: FaceCtx, size: BlockSize, level: number) {
  const sc = ctx.scale;
  if (sc) {
    // 03 3.3: xs to xl are the region's base step -2 to +2, clamped to its max and the stock floor.
    const lo = (STEPS as readonly number[]).indexOf(floorPt(ctx));
    const hi = Math.max(lo, (STEPS as readonly number[]).indexOf(sc.max));
    const at = Math.min(
      hi,
      Math.max(lo, (STEPS as readonly number[]).indexOf(sc.base) + OFFSET[size]),
    );
    return { base: STEPS[at] ?? sc.base, pt: STEPS[Math.max(lo, at - level)] ?? sc.base };
  }
  const base = SIZE_PT[ctx.card ? 'card' : 'paper'][size];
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
  /** Fitting may cut this block to fewer entries or lines (03 3.5 step 4): what it shows, of how many, and the fewest allowed. */
  cuts?: { total: number; shown: number; min: number };
  /** Spacing only: a block like this at the end of a region draws nothing. */
  quiet?: boolean;
  /** Cannot be placed here at all (a code with no room): nothing drawn, one `dropped` event. */
  dropped?: boolean;
}
