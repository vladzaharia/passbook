import { describe, expect, it } from 'vitest';
import { REGIONS } from '../../print/layout-fixtures.ts';
import { mergePackages } from './apply.ts';
import { type Any, baseDoc, edit, man } from './merge-test-fixtures.ts';
import type { MergeResult, PackageDoc, Resolution } from './types.ts';

const withDesign = (d: Any) => {
  d.manifest.paper.design = REGIONS.id;
};
const note = (id: string, text: string, extra: Any = {}) => ({ id, kind: 'note', text, ...extra });
const setRegions = (d: Any, regions: Any) => {
  d.manifest.paper.blocks = { regions };
};
const detailsOf = (d: Any, blocks: Any[], extra: Any = {}) =>
  setRegions(d, { details: { blocks, ...extra } });

const BASE = [note('a', 'x'), note('z', 'z')];

type State = 'unchanged' | 'edited' | 'removed' | 'added' | 'reordered';
const STATES: State[] = ['unchanged', 'edited', 'removed', 'added', 'reordered'];
const listFor = (s: State, side: 'ours' | 'theirs'): Any[] => {
  switch (s) {
    case 'unchanged':
      return [note('a', 'x'), note('z', 'z')];
    case 'edited':
      return [note('a', `x-${side}`), note('z', 'z')];
    case 'removed':
      return [note('z', 'z')];
    case 'added':
      return [note('a', 'x'), note('z', 'z'), note(`n-${side}`, side)];
    case 'reordered':
      return [note('z', 'z'), note('a', 'x')];
  }
};

/** A deep copy with every object's keys in reverse order: merge must not depend on key order. */
const flip = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(flip)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v)
            .reverse()
            .map(([k, x]) => [k, flip(x)]),
        )
      : v;

const canon = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(canon).join(',')}]`
    : v && typeof v === 'object'
      ? `{${Object.keys(v)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${canon((v as Any)[k])}`)
          .join(',')}}`
      : JSON.stringify(v);

function merge(
  fill: (d: Any) => void,
  o: (d: Any) => void,
  t: (d: Any) => void,
  picks: Record<string, Resolution> = {},
  flipped = false,
): MergeResult {
  const base = edit(edit(baseDoc(), withDesign), fill);
  const f = (d: PackageDoc) => (flipped ? (flip(d) as PackageDoc) : d);
  return mergePackages(f(base), f(edit(base, o)), f(edit(base, t)), { picks, designs: [REGIONS] });
}
const regionOf = (r: MergeResult, name = 'details') => man(r).paper.blocks?.regions?.[name];
const blocksOf = (r: MergeResult, name = 'details'): Any[] => regionOf(r, name)?.blocks ?? [];
const idsOf = (r: MergeResult, name = 'details') => blocksOf(r, name).map((b) => b.id);
const codes = (r: MergeResult) => r.conflicts.map((c) => c.code).sort();
const seed = (d: Any) => detailsOf(d, BASE);

const CONFLICT: Partial<Record<`${State}/${State}`, string>> = {
  'edited/edited': 'PAPER_BLOCK_MERGE_FIELD',
  'edited/removed': 'PAPER_BLOCK_MERGE_REMOVED',
  'removed/edited': 'PAPER_BLOCK_MERGE_REMOVED',
};

describe('paper.blocks merge: every pair of states for one block', () => {
  for (const os of STATES)
    for (const ts of STATES) {
      it(`ours ${os}, theirs ${ts}`, () => {
        const run = (flipped: boolean) =>
          merge(
            seed,
            (d) => detailsOf(d, listFor(os, 'ours')),
            (d) => detailsOf(d, listFor(ts, 'theirs')),
            {},
            flipped,
          );
        const r = run(false);
        // Same result whatever the key order of the inputs.
        const again = run(true);
        expect(canon(man(again).paper.blocks)).toBe(canon(man(r).paper.blocks));
        expect(codes(again)).toEqual(codes(r));

        // Conflicts: exactly the ones the table names.
        const want = CONFLICT[`${os}/${ts}` as `${State}/${State}`];
        expect(codes(r)).toEqual(want ? [want] : []);

        const got = blocksOf(r);
        const text = (id: string) => got.find((b) => b.id === id)?.text;
        // An unpicked conflict is ours: an edit of ours stays, and so does a removal of ours.
        if (os === 'edited') expect(text('a')).toBe('x-ours');
        if (ts === 'edited' && os !== 'edited' && os !== 'removed')
          expect(text('a')).toBe('x-theirs');
        if (os === 'removed' && ts === 'edited') expect(text('a')).toBeUndefined();
        // A removal takes effect only when the other side did not edit the block.
        if ((os === 'removed' || ts === 'removed') && os !== 'edited' && ts !== 'edited')
          expect(text('a')).toBeUndefined();
        // Both sides' additions are kept.
        if (os === 'added') expect(text('n-ours')).toBe('ours');
        if (ts === 'added') expect(text('n-theirs')).toBe('theirs');
        // No block is duplicated.
        expect(new Set(idsOf(r)).size).toBe(idsOf(r).length);
        // A reorder on one side only is taken.
        if (os === 'reordered' && (ts === 'unchanged' || ts === 'edited'))
          expect(idsOf(r)).toEqual(['z', 'a']);
        if (ts === 'reordered' && (os === 'unchanged' || os === 'edited'))
          expect(idsOf(r)).toEqual(['z', 'a']);
        if (os === 'unchanged' && ts === 'unchanged') expect(idsOf(r)).toEqual(['a', 'z']);
      });
    }

  it("additions on both sides are kept in the engine's order: the same inputs, the same list", () => {
    const add = (id: string) => (d: Any) => detailsOf(d, [...BASE, note(id, id)]);
    const r = merge(seed, add('n1'), add('n2'));
    const swapped = merge(seed, add('n2'), add('n1'));
    expect(new Set(idsOf(r))).toEqual(new Set(['a', 'z', 'n1', 'n2']));
    expect(idsOf(r)).toEqual(['a', 'z', 'n2', 'n1']);
    expect(idsOf(swapped)).toEqual(['a', 'z', 'n1', 'n2']);
    expect(r.conflicts).toEqual([]);
  });
});

describe('paper.blocks merge: conflicts', () => {
  const ed = (d: Any) => detailsOf(d, [note('a', 'x-ours'), note('z', 'z')]);
  const gone = (d: Any) => detailsOf(d, [note('z', 'z')]);

  it('an edit against a removal is a reviewed conflict; the unpicked result is ours on both sides', () => {
    const r = merge(seed, gone, ed);
    expect(r.status).toBe('conflicted');
    expect(r.conflicts[0]).toMatchObject({
      kind: 'delete-modify',
      code: 'PAPER_BLOCK_MERGE_REMOVED',
    });
    expect(idsOf(r)).toEqual(['z']);
    const other = merge(seed, ed, gone);
    expect(other.conflicts[0]).toMatchObject({ kind: 'modify-delete' });
    expect(blocksOf(other)[0]).toMatchObject({ id: 'a', text: 'x-ours' });
  });

  it('the reviewer can take the removal or the edit', () => {
    const id = merge(seed, gone, ed).conflicts[0]?.id as string;
    expect(idsOf(merge(seed, gone, ed, { [id]: 'ours' }))).toEqual(['z']);
    const kept = merge(seed, gone, ed, { [id]: 'theirs' });
    expect(kept.conflicts).toEqual([]);
    expect(blocksOf(kept)[0]).toMatchObject({ id: 'a', text: 'x-ours' });
  });

  it('the same id with a different kind is a conflict that keeps ours', () => {
    const r = merge(
      seed,
      (d) => detailsOf(d, [note('a', 'x', { lines: 3 }), note('z', 'z')]),
      (d) => detailsOf(d, [{ id: 'a', kind: 'heading', text: 'y' }, note('z', 'z')]),
    );
    expect(codes(r)).toEqual(['PAPER_BLOCK_MERGE_KIND']);
    expect(blocksOf(r)[0]).toMatchObject({ id: 'a', kind: 'note', lines: 3 });
  });

  it('two different adds under one id are a conflict', () => {
    const r = merge(
      seed,
      (d) => detailsOf(d, [...BASE, note('n', 'ours')]),
      (d) => detailsOf(d, [...BASE, note('n', 'theirs')]),
    );
    expect(codes(r)).toEqual(['PAPER_BLOCK_MERGE_ADD']);
    expect(blocksOf(r).find((b) => b.id === 'n')?.text).toBe('ours');
  });

  it('both sides reordering differently is a conflict', () => {
    const three = [note('a', 'a'), note('b', 'b'), note('c', 'c')];
    const r = merge(
      (d) => detailsOf(d, three),
      (d) => detailsOf(d, [three[1], three[0], three[2]] as Any[]),
      (d) => detailsOf(d, [three[2], three[0], three[1]] as Any[]),
    );
    expect(codes(r)).toEqual(['PAPER_BLOCK_MERGE_ORDER']);
    expect(idsOf(r).sort()).toEqual(['a', 'b', 'c']);
  });

  it('a block edited on different fields on both sides merges per field', () => {
    const full = (d: Any) => detailsOf(d, [note('a', 'x', { lines: 1 })]);
    const r = merge(
      full,
      (d) => detailsOf(d, [note('a', 'mine', { lines: 1 })]),
      (d) => detailsOf(d, [note('a', 'x', { lines: 2 })]),
    );
    expect(r.conflicts).toEqual([]);
    expect(blocksOf(r)[0]).toMatchObject({ text: 'mine', lines: 2 });
  });
});

describe('paper.blocks merge: tombstones', () => {
  const tagged = (id: string, from: string, text: string) => note(id, text, { from });
  const base = (d: Any) =>
    detailsOf(d, [tagged('a', 'ba', 'x'), tagged('z', 'bz', 'z')], { base: 'aaaaaaaaaaaaaaaa' });

  it('a block removed on one side with its tombstone, edited on the other, stays removed until the edit is picked', () => {
    const ours = (d: Any) =>
      detailsOf(d, [tagged('z', 'bz', 'z')], { removed: ['ba'], base: 'aaaaaaaaaaaaaaaa' });
    const theirs = (d: Any) =>
      detailsOf(d, [tagged('a', 'ba', 'x-theirs'), tagged('z', 'bz', 'z')], {
        base: 'aaaaaaaaaaaaaaaa',
      });
    const r = merge(base, ours, theirs);
    expect(codes(r)).toEqual(['PAPER_BLOCK_MERGE_REMOVED']);
    expect(idsOf(r)).toEqual(['z']);
    expect(regionOf(r).removed).toEqual(['ba']);
    const id = r.conflicts[0]?.id as string;
    const kept = merge(base, ours, theirs, { [id]: 'theirs' });
    expect(kept.conflicts).toEqual([]);
    expect(idsOf(kept)).toEqual(['a', 'z']);
    expect(blocksOf(kept)[0]).toMatchObject({ text: 'x-theirs' });
    expect(regionOf(kept).removed).toBeUndefined();
    const gone = merge(base, ours, theirs, { [id]: 'ours' });
    expect(gone.conflicts).toEqual([]);
    expect(idsOf(gone)).toEqual(['z']);
    expect(regionOf(gone).removed).toEqual(['ba']);
  });

  it('ours edited, theirs removed with a tombstone: the edit stays and the removal is the candidate', () => {
    const ours = (d: Any) =>
      detailsOf(d, [tagged('a', 'ba', 'x-ours'), tagged('z', 'bz', 'z')], {
        base: 'aaaaaaaaaaaaaaaa',
      });
    const theirs = (d: Any) =>
      detailsOf(d, [tagged('z', 'bz', 'z')], { removed: ['ba'], base: 'aaaaaaaaaaaaaaaa' });
    const r = merge(base, ours, theirs);
    expect(codes(r)).toEqual(['PAPER_BLOCK_MERGE_REMOVED']);
    expect(blocksOf(r)[0]).toMatchObject({ id: 'a', text: 'x-ours' });
    expect(regionOf(r).removed).toBeUndefined();
    const gone = merge(base, ours, theirs, { [r.conflicts[0]?.id as string]: 'theirs' });
    expect(idsOf(gone)).toEqual(['z']);
    expect(regionOf(gone).removed).toEqual(['ba']);
  });

  it('a removal on one side and an untouched copy on the other removes it and keeps the tombstone', () => {
    const r = merge(
      base,
      (d) => detailsOf(d, [tagged('z', 'bz', 'z')], { removed: ['ba'], base: 'aaaaaaaaaaaaaaaa' }),
      () => undefined,
    );
    expect(r.conflicts).toEqual([]);
    expect(idsOf(r)).toEqual(['z']);
    expect(regionOf(r).removed).toEqual(['ba']);
  });

  it('a tombstone against a re-added copy under a new id is a conflict', () => {
    const r = merge(
      base,
      (d) => detailsOf(d, [tagged('z', 'bz', 'z')], { removed: ['ba'], base: 'aaaaaaaaaaaaaaaa' }),
      (d) =>
        detailsOf(d, [tagged('a2', 'ba', 'x'), tagged('z', 'bz', 'z')], {
          base: 'aaaaaaaaaaaaaaaa',
        }),
    );
    expect(r.conflicts.filter((c) => c.code === 'PAPER_BLOCK_MERGE_REMOVED')).toHaveLength(1);
    expect(idsOf(r)).toEqual(['z']);
    const id = r.conflicts[0]?.id as string;
    const kept = merge(
      base,
      (d) => detailsOf(d, [tagged('z', 'bz', 'z')], { removed: ['ba'], base: 'aaaaaaaaaaaaaaaa' }),
      (d) =>
        detailsOf(d, [tagged('a2', 'ba', 'x'), tagged('z', 'bz', 'z')], {
          base: 'aaaaaaaaaaaaaaaa',
        }),
      { [id]: 'theirs' },
    );
    expect(idsOf(kept)).toContain('a2');
    expect(regionOf(kept).removed).toBeUndefined();
  });

  it('removed ids from both sides merge as a set', () => {
    const r = merge(
      base,
      (d) => detailsOf(d, [tagged('z', 'bz', 'z')], { removed: ['ba'], base: 'aaaaaaaaaaaaaaaa' }),
      (d) => detailsOf(d, [tagged('a', 'ba', 'x')], { removed: ['bz'], base: 'aaaaaaaaaaaaaaaa' }),
    );
    expect(r.conflicts).toEqual([]);
    expect(idsOf(r)).toEqual([]);
    expect([...regionOf(r).removed].sort()).toEqual(['ba', 'bz']);
  });

  it('base is a leaf: a value only theirs changed comes with its blocks (P2h)', () => {
    const r = merge(
      base,
      () => undefined,
      (d) =>
        detailsOf(d, [tagged('a', 'ba', 'x2'), tagged('z', 'bz', 'z')], {
          base: 'bbbbbbbbbbbbbbbb',
        }),
    );
    expect(r.conflicts).toEqual([]);
    expect(blocksOf(r)[0]).toMatchObject({ text: 'x2' });
    expect(regionOf(r).base).toBe('bbbbbbbbbbbbbbbb');
  });

  it('base changed on both sides is one conflict that touches no block; ours stays', () => {
    const both = (h: string) => (d: Any) =>
      detailsOf(d, [tagged('a', 'ba', `x-${h}`), tagged('z', 'bz', 'z')], {
        base: h.repeat(16),
      });
    const r = merge(base, both('b'), both('c'));
    expect(r.conflicts.filter((c) => c.path.at(-1) === 'base')).toHaveLength(1);
    expect(regionOf(r).base).toBe('b'.repeat(16));
  });
});
