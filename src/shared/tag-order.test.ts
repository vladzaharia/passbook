import { describe, expect, it } from 'vitest';
import { isReusable, rankTagPasses, type TagPassRank } from './tag-order.ts';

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
  it('puts inside first, then reusable, active, members, anchor, oldest, id', () => {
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
    expect(rankTagPasses(list).map((x) => x.id)).toEqual(['a', 'c', 'b', 'f', 'g', 'h', 'e', 'd']);
  });

  it('keeps a single-use pass the holder is inside on ahead of a reusable one', () => {
    const list = [p('m', { reusable: true }), p('t', { inside: true })];
    expect(rankTagPasses(list).map((x) => x.id)).toEqual(['t', 'm']);
  });

  it('calls everything but single-use reusable', () => {
    expect(
      ['single', 'daily', 'in_out', 'unlimited'].map((m) => isReusable(m as 'single')),
    ).toEqual([false, true, true, true]);
  });

  it('breaks ties by id and does not mutate', () => {
    const list = [p('z'), p('y')];
    expect(rankTagPasses(list).map((x) => x.id)).toEqual(['y', 'z']);
    expect(list[0]?.id).toBe('z');
  });
});
