export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const GAP = 10;

const hits = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Where the chip goes: the first spot around the box that stays inside the form and off every text box.
 * Above, below, then to the side. Never over the code itself; when nothing is free the spot with the fewest text hits wins, clamped into the form.
 */
export function placeChip(
  box: Box,
  chip: { w: number; h: number },
  bounds: { w: number; h: number },
  avoid: readonly Box[],
): { x: number; y: number } {
  const { w, h } = chip;
  const spots = [
    { x: box.x, y: box.y - h - GAP },
    { x: box.x, y: box.y + box.h + GAP },
    { x: box.x + box.w + GAP, y: box.y },
    { x: box.x - w - GAP, y: box.y },
  ];
  const fits = (s: { x: number; y: number }) =>
    s.x >= 0 &&
    s.y >= 0 &&
    s.x + w <= bounds.w &&
    s.y + h <= bounds.h &&
    !avoid.some((t) => hits({ x: s.x, y: s.y, w, h }, t));
  const spot = spots.find(fits);
  if (spot) return spot;
  const clamp = (s: { x: number; y: number }) => ({
    x: Math.min(Math.max(0, s.x), Math.max(0, bounds.w - w)),
    y: Math.min(Math.max(0, s.y), Math.max(0, bounds.h - h)),
  });
  const cost = (s: { x: number; y: number }) =>
    avoid.reduce((n, t) => n + (hits({ x: s.x, y: s.y, w, h }, t) ? 1 : 0), 0);
  let best = clamp(spots[0] as { x: number; y: number });
  for (const s of spots) {
    const c = clamp(s);
    if (cost(c) < cost(best)) best = c;
  }
  return best;
}
