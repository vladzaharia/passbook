export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const GAP = 10;
/** How far the corner brackets reach past the code. */
export const BRACKET = 6;

/** Text keeps a few pixels of air: a chip a hair off a label still reads as covering it. */
const pad = (b: Box): Box => ({ x: b.x - 3, y: b.y - 3, w: b.w + 6, h: b.h + 6 });

const hits = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export interface PlaceOptions {
  /** What the chip must never cover: the code with its plate and brackets. Default: the box plus the brackets. */
  keep?: Box | undefined;
  /** A form with no code may put the chip over its own blank corner when nothing around it is free. */
  inside?: boolean | undefined;
}

/**
 * Where the chip goes: the first spot around the code that stays inside the form, off the code's plate and off every text box.
 * Above, below, then to the side, each aligned left, then right. When nothing is free the spot with the fewest text hits wins,
 * but the code is never covered.
 */
export function placeChip(
  box: Box,
  chip: { w: number; h: number },
  bounds: Box,
  avoid: readonly Box[],
  opts: PlaceOptions = {},
): { x: number; y: number } {
  const { w, h } = chip;
  const ring = {
    x: box.x - BRACKET,
    y: box.y - BRACKET,
    w: box.w + 2 * BRACKET,
    h: box.h + 2 * BRACKET,
  };
  const k = opts.keep;
  const x0 = k ? Math.min(k.x, ring.x) : ring.x;
  const y0 = k ? Math.min(k.y, ring.y) : ring.y;
  const keep = k
    ? {
        x: x0,
        y: y0,
        w: Math.max(k.x + k.w, ring.x + ring.w) - x0,
        h: Math.max(k.y + k.h, ring.y + ring.h) - y0,
      }
    : ring;
  const top = keep.y - h - GAP / 2;
  const bottom = keep.y + keep.h + GAP / 2;
  const spots = [
    { x: box.x, y: top },
    { x: box.x + box.w - w, y: top },
    { x: box.x, y: bottom },
    { x: box.x + box.w - w, y: bottom },
    { x: keep.x + keep.w + GAP / 2, y: box.y },
    { x: keep.x - w - GAP / 2, y: box.y },
  ];
  if (opts.inside) spots.push({ x: box.x + box.w - w - GAP, y: box.y + GAP });
  const clamp = (s: { x: number; y: number }) => ({
    x: Math.min(Math.max(bounds.x, s.x), Math.max(bounds.x, bounds.x + bounds.w - w)),
    y: Math.min(Math.max(bounds.y, s.y), Math.max(bounds.y, bounds.y + bounds.h - h)),
  });
  const at = (s: { x: number; y: number }): Box => ({ x: s.x, y: s.y, w, h });
  const cost = (s: { x: number; y: number }) =>
    (hits(at(s), keep) ? 1000 : 0) + avoid.filter((t) => hits(at(s), pad(t))).length;
  const inside = (s: { x: number; y: number }) =>
    s.x >= bounds.x &&
    s.y >= bounds.y &&
    s.x + w <= bounds.x + bounds.w &&
    s.y + h <= bounds.y + bounds.h;
  const free = spots.find((s) => inside(s) && cost(s) === 0);
  if (free) return free;
  if (!opts.inside) {
    // No named spot is free: any clear spot in the form, nearest the code, beats covering text.
    const cx = box.x + box.w / 2 - w / 2;
    const cy = box.y + box.h / 2 - h / 2;
    let near: { x: number; y: number } | null = null;
    let d = Number.POSITIVE_INFINITY;
    for (let y = bounds.y; y + h <= bounds.y + bounds.h; y += 4)
      for (let x = bounds.x; x + w <= bounds.x + bounds.w; x += 4) {
        const s = { x, y };
        const dist = (x - cx) ** 2 + (y - cy) ** 2;
        if (dist < d && cost(s) === 0) {
          near = s;
          d = dist;
        }
      }
    if (near) return near;
  }
  if (opts.inside) return clamp(spots[spots.length - 1] as { x: number; y: number });
  let best = clamp(spots[0] as { x: number; y: number });
  for (const s of spots) {
    const c = clamp(s);
    if (cost(c) < cost(best)) best = c;
  }
  return best;
}
