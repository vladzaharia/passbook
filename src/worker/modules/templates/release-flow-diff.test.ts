import { describe, expect, it } from 'vitest';
import type { PassJson } from '../../../passkit/types.ts';
import { groupedDiff } from './release-flow-diff.ts';

const side = (back: unknown[], version = '1') =>
  ({
    passJson: { formatVersion: 1, generic: { backFields: back } } as unknown as PassJson,
    assets: [],
    manifest: {},
    version,
  }) as unknown as Parameters<typeof groupedDiff>[1] & object;
const field = (i: number, value = 'v') => ({ key: `k${i}`, value });

describe('groupedDiff', () => {
  it('reports the true count of rows left out of the back group', () => {
    const back = Array.from({ length: 55 }, (_, i) => field(i));
    const groups = groupedDiff(side([]), side(back));
    const g = groups.find((x) => x.group === 'back');
    expect(g?.rows).toHaveLength(55);
    expect(g?.more).toBe(0);
    const big = groupedDiff(side([]), side(Array.from({ length: 505 }, (_, i) => field(i)))).find(
      (x) => x.group === 'back',
    );
    expect(big?.rows).toHaveLength(500);
    expect(big?.more).toBe(5);
  });

  it('lists links and strings as their own groups', () => {
    const groups = groupedDiff(
      {
        ...side([field(1, 'https://a.example')]),
        strings: { 'en/pass.strings': { sha1: 'a', entries: { a: '1' } } },
      },
      {
        ...side([field(1, 'https://b.example')]),
        strings: { 'en/pass.strings': { sha1: 'b', entries: { a: '2' } } },
      },
    );
    expect(groups.map((g) => g.group)).toEqual(['back', 'links', 'strings']);
  });
});
