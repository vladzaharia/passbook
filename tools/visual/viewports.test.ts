import { describe, expect, it } from 'vitest';
import { SHOT_SETS, shotSet, VIEWPORTS, type ViewportKind } from './viewports.ts';

describe('device viewports', () => {
  it('has unique ids', () => {
    const ids = VIEWPORTS.map((v) => v.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps DPR within 1 to 3.5 and sizes positive', () => {
    for (const v of VIEWPORTS) {
      expect(v.dpr).toBeGreaterThanOrEqual(1);
      expect(v.dpr).toBeLessThanOrEqual(3.5);
      expect(v.width).toBeGreaterThan(0);
      expect(v.height).toBeGreaterThan(0);
      expect(v.orientation).toBe(v.width > v.height ? 'landscape' : 'portrait');
    }
  });

  it('resolves every shot set, with no phones in Lobby', () => {
    for (const kind of Object.keys(SHOT_SETS) as ViewportKind[]) {
      expect(shotSet(kind).length).toBeGreaterThan(0);
    }
    expect(shotSet('lobby').every((v) => v.width >= 600 && v.kind === 'lobby')).toBe(true);
  });
});
