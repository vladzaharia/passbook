import { describe, expect, it } from 'vitest';
import {
  FENCE_EXPRS,
  fenceExpected,
  type SpecFenceRow,
  specFenceHolds,
} from './repo-pass-fence-predicates.ts';

const pass = {
  id: 'p1',
  orgId: 'o1',
  mode: 'live',
  credentialGeneration: 2,
  lifecycleGeneration: 3,
  templateVersion: 'v1',
};
const expected = fenceExpected(pass, ['r1'], 7);
/** The row the speculative CTE would return for the same pass: every slot as expected, live. */
const rowFor = (overrides: Record<string, unknown> = {}): SpecFenceRow => {
  const row: SpecFenceRow = { rules: null, standing: 1 };
  expected.forEach((value, i) => {
    if (value !== undefined) row[`f${i}`] = value;
  });
  return Object.assign(row, overrides);
};

describe('the speculative pass fence', () => {
  it('holds when every expected slot matches', () => {
    expect(specFenceHolds(rowFor(), expected)).toBe(true);
  });

  it('misses when the CTE picked another pass than the evaluated one (slot 0)', () => {
    expect(specFenceHolds(rowFor({ f0: 'p2' }), expected)).toBe(false);
  });

  it('misses when the pass is not live', () => {
    expect(specFenceHolds(rowFor({ standing: 0 }), expected)).toBe(false);
  });

  it('compares the generations and the org revision as numbers', () => {
    const numeric = [3, 4, 8];
    for (const slot of numeric) expect(typeof expected[slot]).toBe('number');
    expect(FENCE_EXPRS).toHaveLength(expected.length);
    for (const slot of numeric)
      expect(specFenceHolds(rowFor({ [`f${slot}`]: String(expected[slot]) }), expected)).toBe(
        false,
      );
  });
});
