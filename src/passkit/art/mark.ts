// The LiveCode overlay stage: draws the mark from the shared shape nodes (the kit's and SSR's own
// source) into pass art. Wallet images are mono only: one ink, never Foil Run or brand colours.
// Static open pose only: a pass image cannot move.
import { type LiveCodeNode, liveCodeSvg } from '../../shared/live-code-mark.ts';
import type { Rgba } from '../stamps/png.ts';
import { blend, luma, parseColor, type Rgb, WHITE } from './color.ts';
import {
  dashes,
  flattenPath,
  mapLine,
  roundRect,
  strokeField,
  type Transform,
} from './mark-path.ts';
import { type LiveCodePlacement, liveCodeBox } from './placement.ts';
import { fillCoverage } from './raster.ts';
import { POSTER } from './schema.ts';

/** What lies under the mark: the template's own ground, or a photo. */
export type LiveCodeGround = 'light' | 'dark' | 'photo';

/**
 * The mark's one ink. Light grounds take the pass's foreground; dark and photo grounds take the
 * foreground when it is already light, else white. There is no coloured form on a wallet.
 */
export function liveCodeInk(foreground: Rgb, ground: LiveCodeGround): Rgb {
  if (ground === 'light') return foreground;
  return ground === 'dark' && luma(foreground) >= 0.6 ? foreground : WHITE;
}

/** A mark to draw into poster art: where, and its single mono ink (the type has no other paint). */
export interface LiveCodeArt {
  placement: LiveCodePlacement;
  ink: Rgb;
}

interface Grid {
  gx: number;
  gy: number;
  gw: number;
  gh: number;
}

function paintCover(img: Rgba, grid: Grid, cover: Float32Array, rgb: Rgb) {
  for (let row = 0; row < grid.gh; row++) {
    const y = grid.gy + row;
    if (y < 0 || y >= img.height) continue;
    for (let col = 0; col < grid.gw; col++) {
      const x = grid.gx + col;
      const at = row * grid.gw + col;
      const c = Math.min(1, cover[at] as number);
      if (x < 0 || x >= img.width || c <= 0) continue;
      const i = (y * img.width + x) * 4;
      const under = (img.data[i + 3] as number) / 255;
      if (under >= 1) {
        blend(img.data, i, rgb, c);
        continue;
      }
      // Straight-alpha source-over, for a thumbnail with transparent corners.
      const out = c + under * (1 - c);
      for (let k = 0; k < 3; k++)
        img.data[i + k] = Math.round(
          ((rgb[k] as number) * c + (img.data[i + k] as number) * under * (1 - c)) / out,
        );
      img.data[i + 3] = Math.round(out * 255);
    }
  }
}

const num = (v: string | number | undefined, fallback: number) =>
  v === undefined ? fallback : Number(v);

/** Whether a node paints: the mono mark paints only in `currentColor`, which is the ink. */
function paints(value: string | number | undefined): boolean {
  if (value === undefined || value === 'none') return false;
  if (value === 'currentColor') return true;
  throw new Error(`Wallet marks are mono; the mark asked for ${value}.`);
}

function drawNode(
  img: Rgba,
  node: LiveCodeNode,
  ink: Rgb,
  inherited: Record<string, string | number>,
  map: Transform,
  unit: number,
  grid: Grid,
) {
  const a = { ...inherited, ...node.a };
  if (node.a.transform !== undefined) throw new Error('Mark transforms are not supported.');
  if (node.tag === 'g') {
    for (const kid of node.kids ?? []) drawNode(img, kid, ink, a, map, unit, grid);
    return;
  }
  if (node.tag === 'rect') {
    if (!paints(a.fill)) return;
    const pts = roundRect(
      num(a.x, 0),
      num(a.y, 0),
      num(a.width, 0),
      num(a.height, 0),
      num(a.rx, 0),
    );
    const poly = mapLine({ pts, closed: false }, map);
    paintCover(img, grid, fillCoverage([poly], grid.gx, grid.gy, grid.gw, grid.gh), ink);
    return;
  }
  const lines = flattenPath(String(a.d));
  if (paints(a.stroke)) {
    if (num(a.strokeOpacity, 1) === 0) return;
    const width = num(a.strokeWidth, 1) * unit;
    const cap = a.strokeLinecap === 'butt' ? 'butt' : 'round';
    for (const line of lines) {
      const pts = mapLine(line, map);
      let len = 0;
      for (let i = 2; i < pts.length; i += 2)
        len += Math.hypot(
          (pts[i] as number) - (pts[i - 2] as number),
          (pts[i + 1] as number) - (pts[i - 1] as number),
        );
      const pathLength = num(a.pathLength, len);
      const array = String(a.strokeDasharray ?? `${pathLength} 0`)
        .split(/[ ,]+/)
        .map(Number);
      const spans = dashes(pathLength, array, num(a.strokeDashoffset, 0));
      const field = strokeField(pts, width, spans, pathLength / len, grid, {
        cap,
        closed: line.closed,
      });
      paintCover(img, grid, field, ink);
    }
    return;
  }
  if (!paints(a.fill)) return;
  const polys = lines.map((l) => mapLine({ pts: l.pts, closed: false }, map));
  paintCover(img, grid, fillCoverage(polys, grid.gx, grid.gy, grid.gw, grid.gh), ink);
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

/** The legacy thumbnail badge, in points from the thumbnail's bottom-right corner. */
export const LIVE_CODE_BADGE = {
  plate: 18,
  inset: 4,
  radius: 5,
  mark: 14,
  fill: '#0B1426',
} as const;

/**
 * The badge on a legacy front's thumbnail, in place: an 18 pt plate 4 pt in from the bottom-right
 * corner with the 14 pt Tick in the pass's ink, made light as the navy plate needs. `scale` is pixels
 * per point (the image's @ scale).
 */
export function drawLiveCodeBadge(img: Rgba, scale: number, ink: Rgb): void {
  const b = LIVE_CODE_BADGE;
  const x = img.width / scale - b.inset - b.plate;
  const y = img.height / scale - b.inset - b.plate;
  const grid = {
    gx: Math.floor(x * scale),
    gy: Math.floor(y * scale),
    gw: Math.ceil(b.plate * scale) + 2,
    gh: Math.ceil(b.plate * scale) + 2,
  };
  const plate = roundRect(x * scale, y * scale, b.plate * scale, b.plate * scale, b.radius * scale);
  const fill = parseColor(b.fill) as Rgb;
  paintCover(img, grid, fillCoverage([plate], grid.gx, grid.gy, grid.gw, grid.gh), fill);
  const inset = (b.plate - b.mark) / 2;
  drawLiveCode(
    img,
    'mark',
    { x: (x + inset) * scale, y: (y + inset) * scale, height: b.mark * scale, size: b.mark },
    liveCodeInk(ink, 'dark'),
  );
}
