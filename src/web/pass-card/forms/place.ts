export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const GAP = 6;

const hits = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Where the chip goes: the first spot around the box that stays inside the form and off every text box.
 * Above, below, then to the side, then inside the box's own corners; the last resort is the top left, clamped.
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
    { x: box.x + GAP, y: box.y + GAP },
    { x: box.x + GAP, y: box.y + box.h - h - GAP },
  ];
  const fits = (s: { x: number; y: number }) =>
    s.x >= 0 &&
    s.y >= 0 &&
    s.x + w <= bounds.w &&
    s.y + h <= bounds.h &&
    !avoid.some((t) => hits({ x: s.x, y: s.y, w, h }, t));
  const spot = spots.find(fits);
  if (spot) return spot;
  const first = spots[0] as { x: number; y: number };
  return {
    x: Math.min(Math.max(0, first.x), Math.max(0, bounds.w - w)),
    y: Math.min(Math.max(0, first.y), Math.max(0, bounds.h - h)),
  };
}
