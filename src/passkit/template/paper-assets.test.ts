import { describe, expect, it } from 'vitest';
import { printArtMinPx, printArtResolution, printArtSlot } from './paper-assets.ts';

describe('print art resolution', () => {
  it('names the print slots only', () => {
    expect(printArtSlot('print-sponsor-5.png')).toBe('print-sponsor-5');
    expect(printArtSlot('print-sponsor-6.png')).toBeNull();
    expect(printArtSlot('logo.png')).toBeNull();
  });
  it('needs 300 dpi at the largest box', () => {
    expect(printArtMinPx('print-front')).toEqual({ long: 1012, short: 638 });
    expect(printArtResolution('print-front', 1012, 638)).toBeNull();
    expect(printArtResolution('print-front', 638, 1012)).toBeNull();
    expect(printArtResolution('print-front', 1010, 638)).toMatch(/Needs 1012 × 638/);
    expect(printArtResolution('print-sponsor-1', 355, 142)).toBeNull();
  });
});
