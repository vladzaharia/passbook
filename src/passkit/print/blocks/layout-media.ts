/** `logo` and `image` set on the region's width (03 3.3): sized by `height`, never wider than the box. */

import type { Placed } from '../frames.ts';
import { derivedMono, drawLogo } from '../layout-media.ts';
import { guarded } from '../layout-text.ts';
import type { FaceCtx } from '../layout-types.ts';
import { INK, PAPER } from '../palette.ts';
import type { SceneItem } from '../scene.ts';
import type { Laid } from './layout-size.ts';
import type { Block } from './schema.ts';

type Of<K extends Block['kind']> = Extract<Block, { kind: K }>;
const STEPS = ['s', 'm', 'l'] as const;
const IMAGE_MM = { card: { s: 14, m: 20, l: 28 }, paper: { s: 20, m: 35, l: 55 } } as const;
const OUTLINE = 0.4;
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

/**
 * An org-uploaded image in its box, `contain` by default. A missing image draws nothing: the save
 * check raises PAPER_BLOCK_IMAGE. Mono keeps it as content: greyscale inside a 0.4 mm outline.
 */
export function layoutImage(
  ctx: FaceCtx,
  b: Of<'image'>,
  x: number,
  y: number,
  w: number,
  level: number,
): Laid | undefined {
  const ref = guarded(ctx, b.id, ctx.input.images?.art?.[b.slot]);
  if (!ref) return undefined;
  const h = IMAGE_MM[ctx.card ? 'card' : 'paper'][stepAt(b.height, level)];
  const fit = b.fit ?? 'contain';
  const items: SceneItem[] = derivedMono(ctx)
    ? [
        {
          type: 'rect',
          x: x + OUTLINE / 2,
          y: y + OUTLINE / 2,
          w: w - OUTLINE,
          h: h - OUTLINE,
          fill: PAPER,
          stroke: { width: OUTLINE, role: INK },
        },
        {
          type: 'image',
          x: x + OUTLINE,
          y: y + OUTLINE,
          w: w - 2 * OUTLINE,
          h: h - 2 * OUTLINE,
          ref,
          fit,
          greyscale: true,
        },
      ]
    : [{ type: 'image', x, y, w, h, ref, fit }];
  return { items, h, base: 0, pt: 0, ellipsized: false, lossy: false };
}
