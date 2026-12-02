import { describe, expect, it } from 'vitest';
import { REGIONS } from '../../print/layout-fixtures.ts';
import type { PrintDesign } from '../../print/schema.ts';
import { mergePackages } from './apply.ts';
import { type Any, baseDoc, edit, man } from './merge-test-fixtures.ts';
import type { MergeResult, Resolution } from './types.ts';

const note = (id: string, text: string, extra: Any = {}) => ({ id, kind: 'note', text, ...extra });
const code = (id: string) => ({ id, kind: 'code', link: 'org-site' });
const put = (regions: Any) => (d: Any) => {
  d.manifest.paper.blocks = { regions };
};
const withDesign = (d: Any) => {
  d.manifest.paper.design = REGIONS.id;
};

function merge(
  fill: (d: Any) => void,
  o: (d: Any) => void,
  t: (d: Any) => void,
  picks: Record<string, Resolution> = {},
  designs: readonly PrintDesign[] | undefined = [REGIONS],
  design = true,
): MergeResult {
  const base = edit(design ? edit(baseDoc(), withDesign) : baseDoc(), fill);
  return mergePackages(base, edit(base, o), edit(base, t), { picks, designs });
}
const regionOf = (r: MergeResult, name: string) => man(r).paper.blocks?.regions?.[name];
const idsOf = (r: MergeResult, name = 'details'): string[] =>
  (regionOf(r, name)?.blocks ?? []).map((b: Any) => b.id);
const keeps = (p: string, n: number) =>
  Array.from({ length: n }, (_, i) => note(`${p}${i}`, p, { keep: true }));

describe('paper.blocks merge: the save-time checks gate the result', () => {
  it('N3: a theirs text edit merges clean while ours alone has too many keeps', () => {
    const fill = put({ details: { blocks: keeps('k', 4) } });
    const r = merge(
      fill,
      () => {},
      put({
        details: { blocks: [note('k0', 'edited', { keep: true }), ...keeps('k', 4).slice(1)] },
      }),
    );
    expect(r.conflicts).toEqual([]);
    expect(r.status).toBe('clean');
    expect(regionOf(r, 'details').blocks[0].text).toBe('edited');
  });

  it('a second code on a face is refused as one conflict; a theirs pick stays blocked', () => {
    const fill = put({ lead: { blocks: [] } });
    const ours = put({ lead: { blocks: [code('c1')] } });
    const theirs = put({ lead: { blocks: [code('c2')] } });
    const r = merge(fill, ours, theirs);
    expect(idsOf(r, 'lead')).toEqual(['c1']);
    expect(r.conflicts.map((c) => c.id)).toEqual(['paper:blocks/c2']);
    expect(r.conflicts.map((c) => c.code)).toEqual(['PAPER_BLOCK_MERGE_LIMIT']);
    const id = r.conflicts[0]?.id as string;
    const t = merge(fill, ours, theirs, { [id]: 'theirs' });
    expect(idsOf(t, 'lead')).toEqual(['c1']);
    expect(t.conflicts[0]?.blocked).toBe(true);
    const o = merge(fill, ours, theirs, { [id]: 'ours' });
    expect(o.conflicts).toEqual([]);
    expect(idsOf(o, 'lead')).toEqual(['c1']);
  });

  it('a block added to a region the design lacks is a conflict that keeps ours', () => {
    const fill = put({ info: { blocks: [] } });
    const r = merge(
      fill,
      () => {},
      put({ info: { blocks: [] }, details: { blocks: [note('n', 'n')] } }),
      {},
      undefined,
      false,
    );
    expect(r.conflicts.map((c) => c.code)).toEqual(['PAPER_BLOCK_MERGE_LIMIT']);
    expect(idsOf(r)).toEqual([]);
  });

  it('N2: a block theirs removed and re-added under a new id leaves one tagged copy', () => {
    const tag = { from: 'f1', fromHash: '0123456789abcdef' };
    const fill = put({ details: { blocks: [note('x', 'x', tag)] } });
    const r = merge(
      fill,
      put({ details: { blocks: [note('x', 'edited', tag)] } }),
      put({ details: { blocks: [note('y', 'x', tag)] } }),
    );
    const blocks = regionOf(r, 'details').blocks;
    expect(blocks.map((b: Any) => b.id).sort()).toEqual(['x', 'y']);
    expect(blocks.filter((b: Any) => b.from === 'f1').map((b: Any) => b.id)).toEqual(['x']);
    expect(blocks.find((b: Any) => b.id === 'x').text).toBe('edited');
    expect(r.conflicts.map((c) => c.code)).toEqual(['PAPER_BLOCK_MERGE_REMOVED']);
  });

  it('N4: theirs dropping a region ours changed is one conflict; ours stays unless picked', () => {
    const fill = put({ lead: { blocks: [note('a', 'a')] }, details: { blocks: [note('d', 'd')] } });
    const ours = put({
      lead: { blocks: [note('a', 'mine')] },
      details: { blocks: [note('d', 'd')] },
    });
    const theirs = put({ details: { blocks: [note('d', 'd')] } });
    const r = merge(fill, ours, theirs);
    expect(r.conflicts.map((c) => c.code)).toEqual(['PAPER_BLOCK_MERGE_REGION']);
    expect(regionOf(r, 'lead').blocks[0].text).toBe('mine');
    const id = r.conflicts[0]?.id as string;
    const t = merge(fill, ours, theirs, { [id]: 'theirs' });
    expect(t.conflicts).toEqual([]);
    expect(regionOf(t, 'lead')).toBeUndefined();
  });

  it('N5: a refused block leaves no field conflicts of its own', () => {
    const eight = Array.from({ length: 8 }, (_, i) => note(`b${i}`, 'b'));
    const fill = put({ info: { blocks: [note('x', 'x')] }, details: { blocks: eight } });
    const r = merge(
      fill,
      put({ info: { blocks: [note('x', 'o')] }, details: { blocks: eight } }),
      put({ info: { blocks: [] }, details: { blocks: [...eight, note('x', 't')] } }),
    );
    expect(r.conflicts.map((c) => [c.code, c.path.at(-1)])).toEqual([
      ['PAPER_BLOCK_MERGE_LIMIT', 'x'],
    ]);
    expect(idsOf(r, 'info')).toEqual(['x']);
  });
});
