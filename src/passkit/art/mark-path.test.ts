import { describe, expect, it } from 'vitest';
import { dashes, strokeField } from './mark-path.ts';

// A horizontal line from x 10 to x 50 at y 20, 4 px wide, on a 60 x 40 grid.
const LINE = [10, 20, 50, 20];
const GRID = { gx: 0, gy: 0, gw: 60, gh: 40 };
const at = (cover: Float32Array, x: number, y: number) => cover[y * GRID.gw + x] as number;

describe('strokeField', () => {
  it('a butt dash stops at its ends; a round one runs half the width past them', () => {
    const spans = dashes(40, [20, 20], -10); // one dash from 10 to 30 along the line: x 20 to 40.
    expect(spans).toEqual([[10, 30]]);
    const butt = strokeField(LINE, 4, spans, 1, GRID, { cap: 'butt', closed: false });
    const round = strokeField(LINE, 4, spans, 1, GRID, { cap: 'round', closed: false });
    expect(at(butt, 30, 20)).toBe(1);
    expect(at(butt, 20, 20)).toBe(1);
    expect(at(butt, 39, 20)).toBe(1);
    // Pixel 18 is centred 1.5 px before the dash start: outside a butt cap, inside a round one.
    expect(at(butt, 19, 20)).toBeCloseTo(0, 6);
    expect(at(butt, 18, 20)).toBeCloseTo(0, 6);
    expect(at(butt, 40, 20)).toBeCloseTo(0, 6);
    expect(at(butt, 41, 20)).toBeCloseTo(0, 6);
    expect(at(round, 18, 20)).toBeGreaterThan(0.9);
    expect(at(round, 41, 20)).toBeGreaterThan(0.9);
    // Beside the line, both are cut at half the width.
    expect(at(butt, 30, 23)).toBe(0);
    expect(at(round, 30, 23)).toBe(0);
  });
  it('a closed path has no cap at its seam', () => {
    const square = [10, 10, 30, 10, 30, 30, 10, 30, 10, 10];
    const full = strokeField(square, 2, [[0, 80]], 1, GRID, { cap: 'butt', closed: true });
    expect(at(full, 9, 9)).toBeGreaterThan(0);
    expect(at(full, 10, 10)).toBe(1);
  });
});
