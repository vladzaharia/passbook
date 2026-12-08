import { describe, expect, it } from 'vitest';
import { QuadCodeInputSchema, QuadCodeSchema } from './quad-code.ts';

describe('quad code contracts', () => {
  it('outputs only two spaced groups', () => {
    expect(QuadCodeSchema.safeParse('H6K3 4V5J').success).toBe(true);
    expect(QuadCodeSchema.safeParse('H6K34V5J').success).toBe(false);
    expect(QuadCodeSchema.safeParse('h6k3 4v5j').success).toBe(false);
  });
  it('reads any spacing, case and look-alike into XXXX XXXX', () => {
    expect(QuadCodeInputSchema.parse('h6k34v5j')).toBe('H6K3 4V5J');
    expect(QuadCodeInputSchema.parse(' h6k3-4v5j ')).toBe('H6K3 4V5J');
    expect(QuadCodeInputSchema.parse('N6K3 4U5J')).toBe('M6K3 4V5J');
  });
  it('rejects bad length, characters and oversize input', () => {
    expect(QuadCodeInputSchema.safeParse('H6K3').success).toBe(false);
    expect(QuadCodeInputSchema.safeParse('H6K3 4V5O').success).toBe(false);
    expect(QuadCodeInputSchema.safeParse(`${'H6K3 '.repeat(10)}`).success).toBe(false);
  });
});
