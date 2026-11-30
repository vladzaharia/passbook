import { describe, expect, it } from 'vitest';
import { boxRect, centred, gap, inside, lenMm, overlaps } from './box.ts';

const page = { x: 0, y: 0, w: 100, h: 50 };

describe('box', () => {
  it('reads mm, percentages and percentages with an offset', () => {
    expect(lenMm(12, 100)).toBe(12);
    expect(lenMm('40%', 100)).toBe(40);
    expect(lenMm('50%-3', 100)).toBe(47);
    expect(lenMm('25%+1.5', 50)).toBe(14);
  });

  it('resolves insets, positions and sizes from either edge', () => {
    expect(boxRect({ l: 3, r: 3, t: 2, b: 2 }, page)).toEqual({ x: 3, y: 2, w: 94, h: 46 });
    expect(boxRect({ r: 3, w: 20, b: 3, h: '50%' }, page)).toEqual({ x: 77, y: 22, w: 20, h: 25 });
    expect(boxRect({ l: 1, w: 2, t: 1, h: 2 }, { x: 10, y: 20, w: 30, h: 30 })).toEqual({
      x: 11,
      y: 21,
      w: 2,
      h: 2,
    });
  });

  it('measures overlap, containment and distance', () => {
    const a = { x: 0, y: 0, w: 10, h: 10 };
    expect(overlaps(a, { x: 10, y: 0, w: 5, h: 5 })).toBe(false);
    expect(overlaps(a, { x: 9, y: 9, w: 5, h: 5 })).toBe(true);
    expect(inside({ x: 1, y: 1, w: 8, h: 8 }, a)).toBe(true);
    expect(inside({ x: 1, y: 1, w: 10, h: 8 }, a)).toBe(false);
    expect(gap(a, { x: 13, y: 14, w: 1, h: 1 })).toBe(5);
    expect(centred(a, 4, 2)).toEqual({ x: 3, y: 4, w: 4, h: 2 });
  });
});
