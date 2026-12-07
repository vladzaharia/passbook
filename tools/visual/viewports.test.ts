import { describe, expect, it } from 'vitest';
import { CONSOLE_MIN_HEIGHT, CONSOLE_MIN_WIDTH } from '../../src/shared/scan-surfaces.ts';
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

  it('keeps every operator shot at or above the Console floor', () => {
    for (const v of shotSet('operator')) {
      expect(v.width).toBeGreaterThanOrEqual(CONSOLE_MIN_WIDTH);
      expect(v.height).toBeGreaterThanOrEqual(CONSOLE_MIN_HEIGHT);
    }
  });

  it('pins the scanner shot set to the shortest handheld', () => {
    expect(SHOT_SETS.scanner).toEqual([
      'android-360x640',
      'iphone-14-390x844',
      'ipad-820x1180',
      'laptop-1280x800',
    ]);
  });
});
