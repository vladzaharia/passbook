// The TrueTag mark on pass art: where it sits beside the LiveCode lockup, its ink, and the thumbnail
// badge. Mono only, in one ink; the shape comes from assets/brands through `npm run gen`.
import { WALLET_MARK_NODES } from '../../generated/brand-marks/wallet-nodes.ts';
import { sha1Hex } from '../sign/index.ts';
import type { Rgba } from '../stamps/png.ts';
import type { Rgb } from './color.ts';
import { drawNode, paintCover } from './draw-node.ts';
import { roundRect, type Transform } from './mark-path.ts';
import type { PosterBox } from './placement.ts';
import { fillCoverage } from './raster.ts';
import {
  TRUE_TAG,
  TRUE_TAG_BADGE,
  type TrueTagArt,
  trueTagBadgeBoxes,
  trueTagInk,
} from './true-tag-geometry.ts';

export * from './true-tag-geometry.ts';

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
