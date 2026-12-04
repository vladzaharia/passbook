import { describe, expect, it } from 'vitest';
import { duoDivision, duoPosture, panesOf } from './duo-division.ts';

const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe('duoDivision', () => {
  it('splits on a hinge with a gap', () => {
    const layout = { posture: 'unfolded' as const, division: rect(540, 0, 34, 705) };
    expect(duoDivision(layout)).toEqual({ axis: 'x', at: 540, gap: 34 });
    expect(duoPosture(layout)).toBe(true);
  });
  it('keeps a flat foldable to one surface', () => {
    expect(duoPosture({ posture: 'unfolded', division: rect(557, 0, 0, 705) })).toBe(false);
  });
  it('splits a half-opened fold that occludes nothing', () => {
    const layout = { posture: 'half-folded' as const, division: rect(0, 400, 1000, 0) };
    expect(duoDivision(layout)).toEqual({ axis: 'y', at: 400, gap: 0 });
  });
  it('needs a division: no 50/50 guess', () => {
    expect(duoPosture({ posture: 'unfolded', division: null })).toBe(false);
    expect(duoPosture({ posture: 'half-folded', division: null })).toBe(false);
    expect(duoPosture(undefined)).toBe(false);
  });
  it('ignores the cover display', () => {
    expect(duoPosture({ posture: 'folded', division: rect(540, 0, 34, 705) })).toBe(false);
  });
});

describe('panesOf', () => {
  it('leaves the gap out of the second pane', () => {
    expect(panesOf({ axis: 'x', at: 540, gap: 34 }, 1114, 705)).toEqual([
      { x: 0, y: 0, width: 540, height: 705 },
      { x: 574, y: 0, width: 540, height: 705 },
    ]);
  });
  it('stacks panes on a horizontal hinge', () => {
    expect(panesOf({ axis: 'y', at: 300, gap: 20 }, 800, 900)[1]).toEqual({
      x: 0,
      y: 320,
      width: 800,
      height: 580,
    });
  });
});
