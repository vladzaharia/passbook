// Paints a mono mark's shape nodes (the LiveCode and brand marks' shared node form) into pass art.
import type { LiveCodeNode } from '../../shared/live-code-mark.ts';
import type { Rgba } from '../stamps/png.ts';
import { blend, type Rgb } from './color.ts';
import {
  dashes,
  flattenPath,
  mapLine,
  roundRect,
  strokeField,
  type Transform,
} from './mark-path.ts';
import { fillCoverage } from './raster.ts';

export interface Grid {
  gx: number;
  gy: number;
  gw: number;
  gh: number;
}

export function paintCover(img: Rgba, grid: Grid, cover: Float32Array, rgb: Rgb) {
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

export function drawNode(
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
