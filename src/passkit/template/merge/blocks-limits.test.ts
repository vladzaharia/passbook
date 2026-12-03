import { describe, expect, it } from 'vitest';
import { BlocksExtra } from '../../print/blocks/schema.ts';
import { REGIONS } from '../../print/layout-fixtures.ts';
import { mergePackages } from './apply.ts';
import { type Any, baseDoc, edit, man } from './merge-test-fixtures.ts';
import type { MergeResult, Resolution } from './types.ts';

const withDesign = (d: Any) => {
  d.manifest.paper.design = REGIONS.id;
};
const note = (id: string, text: string, extra: Any = {}) => ({ id, kind: 'note', text, ...extra });
const withRegions = (regions: Any) => (d: Any) => {
  d.manifest.paper.blocks = { regions };
};
const details = (blocks: Any[], extra: Any = {}) => withRegions({ details: { blocks, ...extra } });
const many = (p: string, n: number) => Array.from({ length: n }, (_, i) => note(`${p}${i}`, p));

function merge(
  fill: (d: Any) => void,
  o: (d: Any) => void,
  t: (d: Any) => void,
  picks: Record<string, Resolution> = {},
): MergeResult {
  const base = edit(edit(baseDoc(), withDesign), fill);
  return mergePackages(base, edit(base, o), edit(base, t), { picks, designs: [REGIONS] });
}
const regionOf = (r: MergeResult, name = 'details') => man(r).paper.blocks?.regions?.[name];
const blocksOf = (r: MergeResult, name = 'details'): Any[] => regionOf(r, name)?.blocks ?? [];
const idsOf = (r: MergeResult, name = 'details') => blocksOf(r, name).map((b) => b.id);
const codes = (r: MergeResult) => r.conflicts.map((c) => c.code).sort();
const textOf = (r: MergeResult, id: string) => blocksOf(r).find((b) => b.id === id)?.text;

describe('paper.blocks merge: limits are per block', () => {
  it('over eight: ours whole, theirs additions in order, one conflict per refused block', () => {
    const r = merge(
      details(many('b', 4)),
      details([...many('b', 4), ...many('o', 3)]),
      details([...many('b', 4), ...many('t', 3)]),
    );
    expect([...idsOf(r)].sort()).toEqual(['b0', 'b1', 'b2', 'b3', 'o0', 'o1', 'o2', 't0']);
    expect(codes(r)).toEqual(['PAPER_BLOCK_MERGE_LIMIT', 'PAPER_BLOCK_MERGE_LIMIT']);
    expect(r.conflicts.map((c) => c.path.at(-1)).sort()).toEqual(['t1', 't2']);
  });

  it('E1 and N1: every pick of the three refused blocks gives a valid result with ours kept', () => {
    const fill = details(many('b', 4));
    const ours = details([note('b0', 'o-edit'), ...many('b', 4).slice(1), ...many('o', 3)]);
    const theirs = details([
      many('b', 4)[0] as Any,
      note('b1', 't-edit'),
      ...many('b', 4).slice(2),
      ...many('t', 4),
    ]);
    const r = merge(fill, ours, theirs);
    expect(textOf(r, 'b0')).toBe('o-edit');
    expect(textOf(r, 'b1')).toBe('t-edit');
    expect(idsOf(r)).toHaveLength(8);
    expect(codes(r)).toEqual(Array(3).fill('PAPER_BLOCK_MERGE_LIMIT'));
    const ids = ['t1', 't2', 't3'].map(
      (t) => r.conflicts.find((c) => c.path.at(-1) === t)?.id as string,
    );
    const modes = [undefined, 'ours', 'theirs'] as const;
    for (const x of modes)
      for (const y of modes)
        for (const z of modes) {
          const picks: Record<string, Resolution> = {};
          for (const [n, m] of [x, y, z].entries()) if (m) picks[ids[n] as string] = m;
          const p = merge(fill, ours, theirs, picks);
          const blocks = man(p).paper.blocks;
          expect(BlocksExtra.safeParse(blocks).success).toBe(true);
          expect(idsOf(p).length).toBeLessThanOrEqual(8);
          expect(idsOf(p)).toEqual(expect.arrayContaining(['o0', 'o1', 'o2', 't0']));
          expect(textOf(p, 'b0')).toBe('o-edit');
          expect(textOf(p, 'b1')).toBe('t-edit');
          const left = p.conflicts.filter((c) => c.path.at(-1)?.startsWith('t'));
          expect(left).toHaveLength([x, y, z].filter((m) => m !== 'ours').length);
          for (const c of left) expect(c.blocked === true).toBe(picks[c.id] === 'theirs');
          expect(p.status).toBe(left.length ? 'conflicted' : 'clean');
        }
  });

  it('over 24 in a print refuses the one block that does not fit', () => {
    const fill = withRegions({
      details: { blocks: many('d', 8) },
      stub: { blocks: many('s', 8) },
      lead: { blocks: many('l', 7) },
    });
    const r = merge(
      fill,
      withRegions({
        details: { blocks: many('d', 8) },
        stub: { blocks: many('s', 8) },
        lead: { blocks: [...many('l', 7), note('lo', 'o')] },
      }),
      withRegions({
        details: { blocks: many('d', 8) },
        stub: { blocks: many('s', 8) },
        lead: { blocks: many('l', 7) },
        foot: { blocks: [note('ft', 't')] },
      }),
    );
    expect(codes(r)).toEqual(['PAPER_BLOCK_MERGE_LIMIT']);
    expect(r.conflicts[0]?.path.at(-1)).toBe('ft');
    expect(idsOf(r, 'lead')).toContain('lo');
  });

  it('E2: keep over three refuses the last block that would exceed it', () => {
    const fill = details(many('k', 4));
    const keep = (ids: string[]) => (d: Any) =>
      details(many('k', 4).map((b) => (ids.includes(b.id) ? { ...b, keep: true } : b)))(d);
    const r = merge(fill, keep(['k0', 'k1']), keep(['k2', 'k3']));
    expect(blocksOf(r).filter((b) => b.keep).length).toBe(3);
    expect(codes(r)).toEqual(['PAPER_BLOCK_MERGE_LIMIT']);
    expect(r.conflicts[0]?.path.at(-1)).toBe('k3');
  });

  it('B: a block moved on one side and edited on the other keeps both, with no conflict', () => {
    const r = merge(
      withRegions({ details: { blocks: [note('a', 'x'), note('z', 'z')] } }),
      withRegions({ details: { blocks: [note('z', 'z')] }, lead: { blocks: [note('a', 'x')] } }),
      withRegions({ details: { blocks: [note('a', 'x-t'), note('z', 'z')] } }),
    );
    expect(r.conflicts).toEqual([]);
    expect(idsOf(r)).toEqual(['z']);
    expect(blocksOf(r, 'lead')[0]).toMatchObject({ id: 'a', text: 'x-t' });
  });

  it('C3: an id re-issued as another kind on one side is taken per block', () => {
    const r = merge(
      details([note('a', 'x'), note('z', 'z')]),
      details([note('a', 'x'), note('z', 'z')]),
      details([{ id: 'a', kind: 'spacer', size: 'm' }, note('z', 'z')]),
    );
    expect(r.conflicts).toEqual([]);
    expect(blocksOf(r)[0]).toMatchObject({ id: 'a', kind: 'spacer' });
  });

  it('an id added in two regions is one conflict about that block; ours stays', () => {
    const r = merge(
      withRegions({}),
      withRegions({ lead: { blocks: [note('q', 'o')] } }),
      withRegions({ stub: { blocks: [note('q', 't')] } }),
    );
    expect(r.conflicts.every((c) => c.path.includes('q'))).toBe(true);
    expect(idsOf(r, 'lead')).toEqual(['q']);
    expect(idsOf(r, 'stub')).toEqual([]);
  });

  it('P6d: nine tombstones on each side keep ours and refuse the extras one by one', () => {
    const ids = (p: string) => Array.from({ length: 9 }, (_, i) => `${p}${i}`);
    const r = merge(
      details([]),
      details([], { removed: ids('o') }),
      details([], { removed: ids('t') }),
    );
    expect(regionOf(r).removed).toEqual([...ids('o'), ...ids('t').slice(0, 7)]);
    expect(codes(r)).toEqual(['PAPER_BLOCK_MERGE_LIMIT', 'PAPER_BLOCK_MERGE_LIMIT']);
    expect(r.conflicts.map((c) => c.path.at(-1)).sort()).toEqual(['t7', 't8']);
  });
});
