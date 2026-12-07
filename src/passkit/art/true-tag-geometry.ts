// The TrueTag mark's geometry and ink, free of the pass signer and the rasteriser so the web preview
// can import it. `true-tag.ts` re-exports everything here.
import type { Rgb } from './color.ts';
import { LIVE_CODE_BADGE, liveCodeGround, liveCodeInk } from './live-code-geometry.ts';
import { LIVE_CODE_KEEP, LIVE_CODE_MAX_BOTTOM, type PosterBox } from './placement.ts';
import { POSTER } from './schema.ts';

/** The poster mark: 24 pt, from y 68 (the header row's bottom plus the keep), 20 pt in from a side. */
export const TRUE_TAG = { size: 24, top: 68, inset: 20, keep: LIVE_CODE_KEEP } as const;
/** The legacy thumbnail badge, from its bottom-left corner; the LiveCode badge keeps the bottom-right. */
export const TRUE_TAG_BADGE = { plate: 24, mark: 20, inset: 4, radius: 6 } as const;

/** The mark's paint: `ink` on poster art and on the badge, `plate` (the pass background) under the badge. */
export interface TrueTagArt {
  ink: Rgb;
  plate: Rgb;
}

const overlaps = (a: PosterBox, b: PosterBox, keep: number) =>
  a.x < b.x + b.w + keep &&
  b.x - keep < a.x + a.w &&
  a.y < b.y + b.h + keep &&
  b.y - keep < a.y + a.h;

const side = (x: number, y: number): PosterBox => ({ x, y, w: TRUE_TAG.size, h: TRUE_TAG.size });

/**
 * The mark's box in poster points. Without a lockup it takes the right, where the scrim is heaviest.
 * With one it takes the side opposite the lockup's centre (the other side if that one clashes) and
 * shares its centre line, kept between y 68 and the lockup's lowest bottom.
 */
export function trueTagBox(lockup: PosterBox | null): PosterBox {
  const left = TRUE_TAG.inset;
  const right = POSTER.w - TRUE_TAG.inset - TRUE_TAG.size;
  if (!lockup) return side(right, TRUE_TAG.top);
  const lowest = LIVE_CODE_MAX_BOTTOM - TRUE_TAG.size;
  const y = Math.min(lowest, Math.max(TRUE_TAG.top, lockup.y + lockup.h / 2 - TRUE_TAG.size / 2));
  const first = lockup.x + lockup.w / 2 > POSTER.w / 2 ? left : right;
  const box = side(first, y);
  return overlaps(box, lockup, TRUE_TAG.keep) ? side(first === left ? right : left, y) : box;
}

/** The mark's ink: the pass foreground on a light ground; on a dark one, that when light, else white. */
export const trueTagInk = (colors: { foreground: Rgb; background: Rgb }): Rgb =>
  liveCodeInk(colors.foreground, liveCodeGround(colors.background));

/**
 * The badge's plate and mark boxes in thumbnail points, or null when the thumbnail is too small to
 * hold it beside the LiveCode badge with the keep between them (LiveCode wins).
 */
export function trueTagBadgeBoxes(thumb: { w: number; h: number }) {
  const b = TRUE_TAG_BADGE;
  const gap = thumb.w - LIVE_CODE_BADGE.inset - LIVE_CODE_BADGE.plate - b.inset - b.plate;
  if (gap < LIVE_CODE_KEEP || thumb.h < b.plate + 2 * b.inset) return null;
  const x = b.inset;
  const y = thumb.h - b.inset - b.plate;
  const pad = (b.plate - b.mark) / 2;
  return {
    plate: { x, y, w: b.plate, h: b.plate } satisfies PosterBox,
    mark: { x: x + pad, y: y + pad, w: b.mark, h: b.mark } satisfies PosterBox,
  };
}
