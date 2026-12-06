// Geometry for drawing the LiveCode mark's shape nodes into pixels: an SVG path flattener for the
// commands the mark uses (M L H V A Z, absolute) and an anti-aliased dashed stroke, round or butt.

export interface Polyline {
  pts: number[];
  closed: boolean;
}
export type Transform = (x: number, y: number) => readonly [number, number];

const TOKEN = /[MLHVAZ]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi;

/** Circular arc from (x0, y0) to (x, y), flattened; rotation is ignored (the mark's arcs are circles). */
function arc(
  out: number[],
  x0: number,
  y0: number,
  r0: number,
  large: boolean,
  sweep: boolean,
  x: number,
  y: number,
) {
  const hx = (x0 - x) / 2;
  const hy = (y0 - y) / 2;
  const r = Math.max(r0, Math.hypot(hx, hy));
  const num = r * r * r * r - r * r * hy * hy - r * r * hx * hx;
  const coef =
    (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / (r * r * (hx * hx + hy * hy))));
  const cxp = (coef * r * hy) / r;
  const cyp = (-coef * r * hx) / r;
  const cx = cxp + (x0 + x) / 2;
  const cy = cyp + (y0 + y) / 2;
  const t0 = Math.atan2(hy - cyp, hx - cxp);
  let dt = Math.atan2(-hy - cyp, -hx - cxp) - t0;
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(4, Math.ceil(Math.abs(dt) / (Math.PI / 24)));
  for (let i = 1; i <= n; i++) {
    const t = t0 + (dt * i) / n;
    out.push(cx + r * Math.cos(t), cy + r * Math.sin(t));
  }
}

/** Absolute M, L, H, V, A and Z only; anything else throws, so a new mark shape cannot draw wrong. */
export function flattenPath(d: string): Polyline[] {
  const tok = d.match(TOKEN) ?? [];
  const lines: Polyline[] = [];
  let cur: Polyline | null = null;
  let x = 0;
  let y = 0;
  let i = 0;
  const num = () => {
    const v = Number(tok[i++]);
    if (!Number.isFinite(v)) throw new Error(`Bad number in path: ${d.slice(0, 24)}`);
    return v;
  };
  let cmd = '';
  while (i < tok.length) {
    if (/[A-Za-z]/.test(tok[i] as string)) cmd = tok[i++] as string;
    if (cmd !== cmd.toUpperCase())
      throw new Error(`Relative path command ${cmd} is not supported.`);
    if (cmd === 'Z') {
      if (cur) cur.closed = true;
      cur = null;
      continue;
    }
    if (cmd === 'M') {
      x = num();
      y = num();
      cur = { pts: [x, y], closed: false };
      lines.push(cur);
      cmd = 'L';
      continue;
    }
    if (!cur) {
      cur = { pts: [x, y], closed: false };
      lines.push(cur);
    }
    if (cmd === 'L') {
      x = num();
      y = num();
    } else if (cmd === 'H') x = num();
    else if (cmd === 'V') y = num();
    else if (cmd === 'A') {
      const r = num();
      num();
      num();
      const large = num() !== 0;
      const sweep = num() !== 0;
      const ax = num();
      const ay = num();
      arc(cur.pts, x, y, r, large, sweep, ax, ay);
      x = ax;
      y = ay;
      continue;
    } else throw new Error(`Path command ${cmd} is not supported.`);
    cur.pts.push(x, y);
  }
  return lines;
}

/** A rounded rectangle as one closed polygon. */
export function roundRect(x: number, y: number, w: number, h: number, r: number): number[] {
  const rr = Math.min(r, w / 2, h / 2);
  const pts: number[] = [];
  const corners: [number, number, number][] = [
    [x + w - rr, y + rr, -Math.PI / 2],
    [x + w - rr, y + h - rr, 0],
    [x + rr, y + h - rr, Math.PI / 2],
    [x + rr, y + rr, Math.PI],
  ];
  for (const [cx, cy, a0] of corners)
    for (let k = 0; k <= 6; k++) {
      const a = a0 + (Math.PI / 2) * (k / 6);
      pts.push(cx + rr * Math.cos(a), cy + rr * Math.sin(a));
    }
  return pts;
}

/** The polyline's points mapped, with the closing point repeated when closed. */
export function mapLine(line: Polyline, t: Transform): number[] {
  const out: number[] = [];
  const n = line.pts.length;
  for (let i = 0; i < n + (line.closed ? 2 : 0); i += 2) {
    const [px, py] = t(line.pts[i % n] as number, line.pts[(i + 1) % n] as number);
    out.push(px, py);
  }
  return out;
}

/** Dash intervals along a path of length `len` (in its own units), clipped to the path. */
export function dashes(len: number, array: readonly number[], offset: number): [number, number][] {
  const [on, off] = array as [number, number];
  const period = on + off;
  if (off <= 0) return [[0, len]];
  const out: [number, number][] = [];
  for (let a = (((-offset % period) + period) % period) - period; a < len; a += period) {
    const lo = Math.max(0, a);
    const hi = Math.min(len, a + on);
    if (hi > lo) out.push([lo, hi]);
  }
  return out;
}

/** How a stroke ends: `butt` cuts square at the dash end, `round` adds a half disc. */
export interface StrokeEnds {
  cap: 'round' | 'butt';
  /** A closed path has no cap where it starts and ends: the dashes join there. */
  closed: boolean;
}

/**
 * Dashes of `pts` (pixel coordinates) at `width` px: coverage per pixel of the grid at (gx, gy).
 * `scale` converts the polyline's length to path units (pathLength / length).
 */
export function strokeField(
  pts: readonly number[],
  width: number,
  spans: readonly [number, number][],
  scale: number,
  grid: { gx: number; gy: number; gw: number; gh: number },
  ends: StrokeEnds = { cap: 'round', closed: false },
): Float32Array {
  const { gx, gy, gw, gh } = grid;
  const cover = new Float32Array(gw * gh);
  const acc: number[] = [0];
  for (let i = 2; i < pts.length; i += 2)
    acc.push(
      (acc[acc.length - 1] as number) +
        Math.hypot(
          (pts[i] as number) - (pts[i - 2] as number),
          (pts[i + 1] as number) - (pts[i - 1] as number),
        ) *
          scale,
    );
  const total = acc[acc.length - 1] as number;
  const eps = 1e-6;
  // A dash end is a cap unless it is the seam of a closed path.
  const isCap = (v: number) => !(ends.closed && (v <= eps || v >= total - eps));
  const butt = ends.cap === 'butt';
  const half = width / 2;
  for (const [a, b] of spans)
    for (let row = 0; row < gh; row++)
      for (let col = 0; col < gw; col++) {
        const px = gx + col + 0.5;
        const py = gy + row + 0.5;
        let best = 0;
        for (let s = 0; s + 1 < acc.length; s++) {
          const l0 = acc[s] as number;
          const l1 = acc[s + 1] as number;
          if (l1 <= a || l0 >= b || l1 === l0) continue;
          // The part of this segment inside the dash, as fractions of the segment.
          const f0 = Math.max(0, (a - l0) / (l1 - l0));
          const f1 = Math.min(1, (b - l0) / (l1 - l0));
          const ax = pts[s * 2] as number;
          const ay = pts[s * 2 + 1] as number;
          const dx = (pts[s * 2 + 2] as number) - ax;
          const dy = (pts[s * 2 + 3] as number) - ay;
          const seg = Math.hypot(dx, dy);
          const proj = ((px - ax) * dx + (py - ay) * dy) / (seg * seg);
          const f = Math.min(f1, Math.max(f0, proj));
          let c: number;
          const pastStart = proj < f0 && a >= l0 && isCap(a);
          const pastEnd = proj > f1 && b <= l1 && isCap(b);
          if (butt && (pastStart || pastEnd)) {
            // Beyond a butt cap: side distance to the line, cut by how far past the end it lies.
            const perp = Math.abs((px - ax) * dy - (py - ay) * dx) / seg;
            const over = (pastStart ? f0 - proj : proj - f1) * seg;
            c = clamp01(half - perp + 0.5) * clamp01(0.5 - over);
          } else c = clamp01(half - Math.hypot(ax + dx * f - px, ay + dy * f - py) + 0.5);
          if (c > best) best = c;
        }
        const at = row * gw + col;
        if (best > (cover[at] as number)) cover[at] = best;
      }
  return cover;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
