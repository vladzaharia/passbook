// The LiveCode overlay stage: draws the mark from the shared shape nodes (the kit's and SSR's own
// source) into pass art. Wallet images are mono only: one ink, never Foil Run or brand colours.
// Static open pose only: a pass image cannot move.
import { liveCodeSvg } from '../../shared/live-code-mark.ts';
import type { Rgba } from '../stamps/png.ts';
import { parseColor, type Rgb } from './color.ts';
import { drawNode, paintCover } from './draw-node.ts';
import {
  GOOGLE_HERO_LOCKUP,
  googleHeroInk,
  googleHeroLockupBox,
  LIVE_CODE_BADGE,
  type LiveCodeGround,
  liveCodeBadgeBoxes,
  liveCodeInk,
  meanLumaIn,
} from './live-code-geometry.ts';
import { roundRect, type Transform } from './mark-path.ts';
import { type LiveCodePlacement, liveCodeBox } from './placement.ts';
import { fillCoverage } from './raster.ts';
import { POSTER } from './schema.ts';

/** A mark to draw into poster art: where, and its single mono ink (the type has no other paint). */
export interface LiveCodeArt {
  placement: LiveCodePlacement;
  ink: Rgb;
}

/**
 * Draws one form of the mark with its top-left at (x, y) pixels, `height` pixels tall. `size` is the
 * height in points, which picks the shape (Tick below 16, Modules from 16) the way the kit does.
 */
export function drawLiveCode(
  img: Rgba,
  form: 'mark' | 'lockup',
  at: { x: number; y: number; height: number; size: number },
  ink: Rgb,
) {
  const svg = liveCodeSvg({ form, tone: 'mono', state: 'open', size: at.size });
  const viewW = Number(svg.viewBox.split(' ')[2]);
  const unit = at.height / 24;
  const pad = Math.ceil(unit * 2) + 1;
  const gx = Math.floor(at.x) - pad;
  const gy = Math.floor(at.y) - pad;
  const grid = {
    gx,
    gy,
    gw: Math.ceil(at.x + viewW * unit) + pad - gx,
    gh: Math.ceil(at.y + at.height) + pad - gy,
  };
  const map: Transform = (u, v) => [at.x + u * unit, at.y + v * unit];
  for (const kid of svg.kids) drawNode(img, kid, ink, {}, map, unit, grid);
}

/** Draws the lockup onto poster art at its placement, in place; `img` is any scale of the poster. */
export function drawLiveCodeLockup(img: Rgba, mark: LiveCodeArt): void {
  const s = img.width / POSTER.w;
  const box = liveCodeBox(mark.placement);
  drawLiveCode(
    img,
    'lockup',
    { x: box.x * s, y: box.y * s, height: box.h * s, size: box.h },
    mark.ink,
  );
}

/**
 * The badge on a legacy front's thumbnail, in place: an 18 pt plate 4 pt in from the bottom-right
 * corner with the 14 pt Tick in the pass's ink, made light as the navy plate needs. `scale` is pixels
 * per point (the image's @ scale).
 */
export function drawLiveCodeBadge(img: Rgba, scale: number, ink: Rgb): void {
  const b = LIVE_CODE_BADGE;
  const { plate: p, mark: m } = liveCodeBadgeBoxes({ w: img.width / scale, h: img.height / scale });
  const grid = {
    gx: Math.floor(p.x * scale),
    gy: Math.floor(p.y * scale),
    gw: Math.ceil(b.plate * scale) + 2,
    gh: Math.ceil(b.plate * scale) + 2,
  };
  const plate = roundRect(p.x * scale, p.y * scale, p.w * scale, p.h * scale, b.radius * scale);
  const fill = parseColor(b.fill) as Rgb;
  paintCover(img, grid, fillCoverage([plate], grid.gx, grid.gy, grid.gw, grid.gh), fill);
  drawLiveCode(
    img,
    'mark',
    { x: m.x * scale, y: m.y * scale, height: m.h * scale, size: b.mark },
    liveCodeInk(ink, 'dark'),
  );
}

/** The lockup on a Google hero, in place: at the card's 16, 12 in the ink its own backdrop asks for. */
export function drawGoogleHeroLockup(img: Rgba): void {
  const s = img.width / GOOGLE_HERO_LOCKUP.cardW;
  const box = googleHeroLockupBox();
  const px = { x: box.x * s, y: box.y * s, w: box.w * s, h: box.h * s };
  const ink = googleHeroInk(meanLumaIn(img.data, img.width, img.height, px));
  drawLiveCode(img, 'lockup', { x: px.x, y: px.y, height: px.h, size: box.h }, ink);
}

export { LIVE_CODE_BADGE, type LiveCodeGround, liveCodeInk };
