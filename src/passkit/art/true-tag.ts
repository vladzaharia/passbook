// The TrueTag mark on pass art: where it sits beside the LiveCode lockup, its ink, and the thumbnail
// badge. Mono only, in one ink; the shape comes from assets/brands through `npm run gen`.
import { WALLET_MARK_NODES } from '../../generated/brand-marks/wallet-nodes.ts';
import { sha1Hex } from '../sign/index.ts';
import type { Rgba } from '../stamps/png.ts';
import type { Rgb } from './color.ts';
import { drawNode, paintCover } from './draw-node.ts';
import { LIVE_CODE_BADGE, liveCodeGround, liveCodeInk } from './live-code-geometry.ts';
import { roundRect, type Transform } from './mark-path.ts';
import { LIVE_CODE_KEEP, LIVE_CODE_MAX_BOTTOM, type PosterBox } from './placement.ts';
import { fillCoverage } from './raster.ts';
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

/** The paint for a pass's colours. */
export const trueTagArt = (colors: { foreground: Rgb; background: Rgb }): TrueTagArt => ({
  ink: trueTagInk(colors),
  plate: colors.background,
});

/** Draws the mark into `box` (points) at `scale` pixels per point, in place. */
export function drawTrueTag(img: Rgba, scale: number, box: PosterBox, ink: Rgb): void {
  const x = box.x * scale;
  const y = box.y * scale;
  const unit = (box.h * scale) / 24;
  const pad = Math.ceil(unit * 2) + 1;
  const gx = Math.floor(x) - pad;
  const gy = Math.floor(y) - pad;
  const grid = {
    gx,
    gy,
    gw: Math.ceil(x + box.w * scale) + pad - gx,
    gh: Math.ceil(y + box.h * scale) + pad - gy,
  };
  const map: Transform = (u, v) => [x + u * unit, y + v * unit];
  for (const node of WALLET_MARK_NODES.truetag) drawNode(img, node, ink, {}, map, unit, grid);
}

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

/**
 * The badge on a legacy thumbnail, in place: the pass-background plate with the mark in the pass ink.
 * `scale` is pixels per point. False when the thumbnail cannot hold it.
 */
export function drawTrueTagBadge(img: Rgba, scale: number, art: TrueTagArt): boolean {
  const boxes = trueTagBadgeBoxes({ w: img.width / scale, h: img.height / scale });
  if (!boxes) return false;
  const { plate: p, mark } = boxes;
  const grid = {
    gx: Math.floor(p.x * scale),
    gy: Math.floor(p.y * scale),
    gw: Math.ceil(p.w * scale) + 2,
    gh: Math.ceil(p.h * scale) + 2,
  };
  const r = TRUE_TAG_BADGE.radius * scale;
  const plate = roundRect(p.x * scale, p.y * scale, p.w * scale, p.h * scale, r);
  paintCover(img, grid, fillCoverage([plate], grid.gx, grid.gy, grid.gw, grid.gh), art.plate);
  drawTrueTag(img, scale, mark, art.ink);
  return true;
}

/** A hash of the mark's nodes and geometry, for every key that draws it. */
export const trueTagGeometryKey = (): Promise<string> =>
  sha1Hex(
    new TextEncoder().encode(JSON.stringify([WALLET_MARK_NODES.truetag, TRUE_TAG, TRUE_TAG_BADGE])),
  );
