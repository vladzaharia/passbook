import { describe, expect, it } from 'vitest';
import { rankTagPasses, type TagPassRank } from './tag-order.ts';

const p = (id: string, o: Partial<TagPassRank> = {}): TagPassRank => ({
  reusable: false,
  inside: false,
  inactive: false,
  guest: false,
  anchor: false,
  createdAt: 100,
  id,
  ...o,
});

describe('rankTagPasses', () => {
  it('puts reusable first, then inside, active, members, anchor, oldest, id', () => {
    const list = [
      p('h'),
      p('g', { createdAt: 50 }),
      p('f', { anchor: true }),
      p('e', { guest: true }),
      p('d', { inactive: true }),
      p('c', { inside: true }),
      p('b', { reusable: true }),
      p('a', { reusable: true, inside: true }),
    ];
    expect(rankTagPasses(list).map((x) => x.id)).toEqual(['a', 'b', 'c', 'f', 'g', 'h', 'e', 'd']);
  });

  it('breaks ties by id and does not mutate', () => {
    const list = [p('z'), p('y')];
    expect(rankTagPasses(list).map((x) => x.id)).toEqual(['y', 'z']);
    expect(list[0]?.id).toBe('z');
  });
});
