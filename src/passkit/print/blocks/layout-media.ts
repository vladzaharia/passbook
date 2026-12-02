/** `logo` and `image` set on the region's width (03 3.3): sized by `height`, never wider than the box. */

import type { Placed } from '../frames.ts';
import { drawLogo } from '../layout-media.ts';
import type { FaceCtx } from '../layout-types.ts';
import type { Laid } from './layout-size.ts';
import type { Block } from './schema.ts';

type Of<K extends Block['kind']> = Extract<Block, { kind: K }>;
const STEPS = ['s', 'm', 'l'] as const;
const LOGO_MM = { card: { s: 6, m: 9, l: 12 }, paper: { s: 8, m: 12, l: 18 } } as const;

/** The height step after `level` shrinks: one step down per fitting level, never under `s`. */
export const stepAt = (height: 's' | 'm' | 'l' | undefined, level: number): 's' | 'm' | 'l' =>
  STEPS[Math.max(0, STEPS.indexOf(height ?? 'm') - level)] ?? 's';

/** The org logo, or the brand plate with its initials. Hidden when the print hides the logo. */
export function layoutLogo(
  ctx: FaceCtx,
  b: Of<'logo'>,
  x: number,
  y: number,
  w: number,
  level: number,
): Laid | undefined {
  const side = Math.min(LOGO_MM[ctx.card ? 'card' : 'paper'][stepAt(b.height, level)], w);
  const placed = {
    slot: { id: b.id, type: 'logo', plate: 'bg' },
    rect: { x, y, w: side, h: side },
  } as unknown as Placed;
  const drawn = drawLogo(ctx, placed);
  if (!drawn || drawn.items.length === 0) return undefined;
  return { items: drawn.items, h: side, base: 0, pt: 0, ellipsized: false, lossy: false };
}
