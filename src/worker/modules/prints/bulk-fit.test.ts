import { describe, expect, it } from 'vitest';
import { fitSummary } from './bulk-fit.ts';

describe('fitSummary', () => {
  it('says nothing when fitting changed nothing', () => {
    expect(
      fitSummary([{ passId: 'a' }, { passId: 'b', fit: [{ event: 'shrunk' }] }]),
    ).toBeUndefined();
  });
  it('counts events and names the passes that lost a block', () => {
    expect(
      fitSummary([
        { passId: 'a', fit: [{ event: 'dropped' }, { event: 'moved' }] },
        { passId: 'b', fit: [{ event: 'moved' }] },
        { passId: 'c', fit: [{ event: 'ellipsized' }, { event: 'ellipsized' }] },
      ]),
    ).toEqual({ dropped: 1, ellipsized: 2, overflow: 0, moved: 2, passes: ['a', 'c'] });
  });
  it('reports a block left undrawn', () => {
    expect(fitSummary([{ passId: 'a', fit: [{ event: 'overflow' }] }])).toEqual({
      dropped: 0,
      ellipsized: 0,
      overflow: 1,
      moved: 0,
      passes: ['a'],
    });
  });
  it('counts omitted blocks apart from drops and names their passes', () => {
    expect(
      fitSummary([{ passId: 'a', fit: [{ event: 'omitted' }, { event: 'omitted' }] }]),
    ).toEqual({ dropped: 0, ellipsized: 0, overflow: 0, moved: 0, omitted: 2, passes: ['a'] });
  });
  it('names at most 20 passes', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      passId: `p${i}`,
      fit: [{ event: 'dropped' }],
    }));
    const got = fitSummary(many);
    expect(got?.dropped).toBe(30);
    expect(got?.passes).toHaveLength(20);
  });
});
