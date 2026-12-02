import { describe, expect, it } from 'vitest';
import { resetRegion } from '../../print/blocks/baseline.ts';
import type { Block } from '../../print/blocks/schema.ts';
import { REGIONS, SIGNATURE } from '../../print/layout-fixtures.ts';
import type { PrintDesign } from '../../print/schema.ts';
import { paperManifestIssues } from '../paper-issues.ts';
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

  it('T3: a block added to a region the design does not draw merges clean and is kept', () => {
    const fill = put({ info: { blocks: [] } });
    const r = merge(
      fill,
      () => {},
      put({ info: { blocks: [] }, details: { blocks: [note('n', 'n')] } }),
      {},
      undefined,
      false,
    );
    expect(r.conflicts).toEqual([]);
    expect(idsOf(r)).toEqual(['n']);
  });

  it('T1: only the theirs block the issue names conflicts; text edits to others merge', () => {
    const fill = put({ lead: { blocks: [note('a', 'a'), note('z', 'z')] } });
    const ours = put({ lead: { blocks: [note('a', 'a'), note('z', 'z'), code('c1')] } });
    const theirs = put({
      lead: { blocks: [code('c2'), note('a', 'a-t'), note('z', 'z-t')] },
    });
    const r = merge(fill, ours, theirs);
    expect(r.conflicts.map((c) => c.id)).toEqual(['paper:blocks/c2']);
    const lead = regionOf(r, 'lead').blocks;
    expect(lead.map((b: Any) => [b.id, b.text])).toEqual([
      ['a', 'a-t'],
      ['z', 'z-t'],
      ['c1', undefined],
    ]);
    const o = merge(fill, ours, theirs, { 'paper:blocks/c2': 'ours' });
    expect(o.conflicts).toEqual([]);
    expect(idsOf(o, 'lead')).toEqual(['a', 'z', 'c1']);
  });

  it('T1: a violation ours already has is left alone when theirs adds no contributor', () => {
    const fill = put({ details: { blocks: keeps('k', 4) } });
    const r = merge(
      fill,
      () => {},
      put({ details: { blocks: keeps('k', 4).map((b) => ({ ...b, text: 't' })) } }),
    );
    expect(r.conflicts).toEqual([]);
  });

  it('T2: a design change that stops drawing a region ours fills is one design conflict', () => {
    const fill = (d: Any) => {
      put({ cutout: { blocks: [note('s', 's')] }, details: { blocks: [note('a', 'a')] } })(d);
    };
    const ours = put({
      cutout: { blocks: [note('s', 'mine')] },
      details: { blocks: [note('a', 'a')] },
    });
    const theirs = (d: Any) => {
      d.manifest.paper.design = SIGNATURE.id;
      put({ cutout: { blocks: [note('s', 's')] }, details: { blocks: [note('a', 'a-t')] } })(d);
    };
    const run = (picks: Record<string, Resolution> = {}) =>
      merge(fill, ours, theirs, picks, [REGIONS, SIGNATURE]);
    const r = run();
    expect(r.conflicts.map((c) => c.code)).toEqual(['PAPER_BLOCK_MERGE_DESIGN']);
    expect(man(r).paper.design).toBe(REGIONS.id);
    expect(regionOf(r, 'cutout').blocks[0].text).toBe('mine');
    expect(regionOf(r, 'details').blocks[0].text).toBe('a-t');
    const id = r.conflicts[0]?.id as string;
    const o = run({ [id]: 'ours' });
    expect(o.conflicts).toEqual([]);
    expect(man(o).paper.design).toBe(REGIONS.id);
    const t = run({ [id]: 'theirs' });
    expect(t.conflicts).toEqual([]);
    expect(man(t).paper.design).toBe(SIGNATURE.id);
    expect(regionOf(t, 'cutout').blocks[0].text).toBe('mine');
  });

  it('F4: a theirs size change that puts two codes on one face is one design conflict', () => {
    const fill = (d: Any) => {
      put({ lead: { blocks: [] }, info: { blocks: [] } })(d);
      d.manifest.paper.size = 'cr80';
    };
    const both = put({ lead: { blocks: [code('c1')] }, info: { blocks: [code('c2')] } });
    const theirs = (d: Any) => {
      d.manifest.paper.size = 'letter';
    };
    const run = (picks: Record<string, Resolution> = {}) => merge(fill, both, theirs, picks);
    const r = run();
    expect(r.conflicts.map((c) => c.code)).toEqual(['PAPER_BLOCK_MERGE_DESIGN']);
    expect(man(r).paper.size).toBe(man(merge(fill, both, () => {})).paper.size);
    const id = r.conflicts[0]?.id as string;
    expect(run({ [id]: 'ours' }).conflicts).toEqual([]);
    const t = run({ [id]: 'theirs' });
    expect(t.conflicts.map((c) => [c.code, c.blocked])).toEqual([
      ['PAPER_BLOCK_MERGE_DESIGN', true],
    ]);
    expect(man(t).paper.size).toBe(man(r).paper.size);
    expect(idsOf(t, 'lead')).toEqual(['c1']);
    expect(idsOf(t, 'info')).toEqual(['c2']);
  });

  it('F4: theirs switching faces from both to front never makes a clean invalid result', () => {
    const fill = (d: Any) => {
      put({ lead: { blocks: [] }, info: { blocks: [] } })(d);
      d.manifest.paper.faces = 'both';
      d.manifest.paper.size = 'cr80';
    };
    const both = put({ lead: { blocks: [code('c1')] }, info: { blocks: [code('c2')] } });
    const theirs = (d: Any) => {
      d.manifest.paper.faces = 'front';
    };
    const r = merge(fill, both, theirs);
    const bad = r.status === 'clean' && man(r).paper.faces === 'front';
    const issues = paperManifestIssues(r.merged.manifest as never, { designs: [REGIONS] });
    expect(
      bad ? issues.filter((i) => i.severity === 'error' && i.code.startsWith('PAPER_BLOCK')) : [],
    ).toEqual([]);
  });

  it('T5: picking theirs on the removed copy hands the baseline tag to the re-added block', () => {
    const tag = { from: 'venue', fromHash: '0123456789abcdef' };
    const fill = put({ details: { blocks: [note('venue', 'Hall', tag)] } });
    const ours = put({ details: { blocks: [note('venue', 'Ours', tag)] } });
    const theirs = put({ details: { blocks: [note('venue-2', 'Theirs', tag)] } });
    const r = merge(fill, ours, theirs);
    expect(r.conflicts.map((c) => c.code)).toEqual(['PAPER_BLOCK_MERGE_REMOVED']);
    const free = regionOf(r, 'details').blocks.find((b: Any) => b.id === 'venue-2');
    expect(free.from).toBeUndefined();
    const t = merge(fill, ours, theirs, { [r.conflicts[0]?.id as string]: 'theirs' });
    expect(t.conflicts).toEqual([]);
    const stored = regionOf(t, 'details');
    expect(stored.blocks.map((b: Any) => [b.id, b.from])).toEqual([['venue-2', 'venue']]);
    const out = resetRegion([note('venue', 'Hall') as Block], stored);
    expect(out.ok && out.value.list.blocks).toHaveLength(1);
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
