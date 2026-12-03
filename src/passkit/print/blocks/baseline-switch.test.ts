import { describe, expect, it } from 'vitest';
import { type Baseline, baselineHash, contentHash, materialise, removeBlock } from './baseline.ts';
import { switchDesign } from './baseline-switch.ts';
import type { Block, BlockRegion, RegionList } from './schema.ts';

const note = (id: string, text = id): Block => ({ id, kind: 'note', text });
const tag = (b: Block): Block => ({ ...b, from: b.id, fromHash: contentHash(b) }) as Block;
/** A copy the org edited: the text moves, `fromHash` stays. */
const edit = (b: Block, text: string): Block => ({ ...b, text }) as Block;
/** A copy stored before `fromHash` existed. */
const legacy = (b: Block): Block => ({ ...b, from: b.id }) as Block;
const A: Baseline = [note('venue'), note('doors'), note('terms')];
const B: Baseline = [note('venue', 'Venue B'), note('terms'), note('contact')];
const drawn = (...r: BlockRegion[]) => new Set<BlockRegion>(r);
const ids = (l?: RegionList) => l?.blocks.map((b) => b.id);
const run = (stored: RegionList, o: Partial<Parameters<typeof switchDesign>[0]> = {}) =>
  switchDesign({
    stored: { details: stored },
    from: { details: A },
    to: { details: B },
    drawn: drawn('details'),
    ...o,
  });
const ok = <T>(r: { ok: boolean; value?: T }) => r.value as T;

describe('switchDesign', () => {
  it('an absent region stays absent', () => {
    const r = switchDesign({
      stored: {},
      from: { details: A },
      to: { details: B },
      drawn: drawn('details'),
    });
    expect(r.regions).toEqual({});
  });

  it("untouched copies are rebuilt from the new baseline in place; the new design's other blocks join", () => {
    const r = run(materialise(A));
    expect(r.regions.details?.blocks).toEqual([
      tag(note('venue', 'Venue B')),
      tag(note('terms')),
      tag(note('contact')),
    ]);
    expect(r.dropped).toEqual(['doors']);
    expect(r.regions.details?.base).toBe(baselineHash(B));
  });

  it('an edited copy stays tagged in place and is never duplicated or overwritten', () => {
    const l = materialise(A);
    l.blocks[0] = edit(l.blocks[0] as Block, 'Mine');
    const r = run(l);
    expect(r.regions.details?.blocks[0]).toEqual(edit(tag(note('venue')), 'Mine'));
    expect(r.freed).toEqual([]);
    expect(ids(r.regions.details)).toEqual(['venue', 'terms', 'contact']);
  });

  it('an edited copy whose tag the new baseline lacks becomes a free block, once', () => {
    const l = materialise(A);
    l.blocks[1] = edit(l.blocks[1] as Block, 'Mine');
    const r = run(l);
    expect(r.regions.details?.blocks.find((b) => b.id === 'doors')).toEqual(note('doors', 'Mine'));
    expect(r.freed).toEqual(['doors']);
    expect(r.dropped).toEqual([]);
  });

  it('org-own blocks keep their place', () => {
    const l = materialise(A);
    l.blocks.splice(1, 0, note('mine'));
    expect(ids(run(l).regions.details)).toEqual(['venue', 'mine', 'terms', 'contact']);
  });

  it('tombstones are honoured and kept, also for ids the new design lacks', () => {
    const l = ok(removeBlock(ok(removeBlock(materialise(A), 'terms')), 'doors')) as RegionList;
    const r = run(l);
    expect(ids(r.regions.details)).toEqual(['venue', 'contact']);
    expect(r.regions.details?.removed).toEqual(['terms', 'doors']);
  });

  it('copies stored without fromHash are untouched only when equal to a baseline block', () => {
    const l: RegionList = {
      blocks: [legacy(note('venue', 'Venue B2')), legacy(note('doors')), legacy(note('terms'))],
    };
    const r = run(l, { from: undefined });
    expect(r.freed).toEqual(['doors']);
    expect(r.regions.details?.blocks.map((b) => b.from)).toEqual([
      'venue',
      undefined,
      'terms',
      'contact',
    ]);
    const known = run(l);
    expect(known.dropped).toEqual(['doors']);
  });

  it('a region the new design does not draw is kept whole and reported', () => {
    const r = run(materialise(A), { to: {}, drawn: drawn('info') });
    expect(r.regions.details).toEqual(materialise(A));
    expect(r.notes).toEqual([
      { code: 'PAPER_BLOCK_REGION', region: 'details', ids: ['venue', 'doors', 'terms'] },
    ]);
  });

  it('away to a design without the region and back again restores it unchanged, tags intact', () => {
    const l = materialise(A);
    l.blocks[1] = edit(l.blocks[1] as Block, 'Mine');
    l.blocks.push(note('mine'));
    const away = run(l, { to: {}, drawn: drawn('info') });
    const back = switchDesign({
      stored: away.regions,
      from: {},
      to: { details: A },
      drawn: drawn('details'),
    });
    expect(back.regions.details).toEqual(l);
    expect(back.freed).toEqual([]);
  });

  it('away, then to a different design: untouched copies are told by fromHash, so none is duplicated', () => {
    const l = materialise(A);
    l.blocks[0] = edit(l.blocks[0] as Block, 'Mine');
    const away = run(l, { to: {}, drawn: drawn('info') });
    const r = switchDesign({
      stored: away.regions,
      from: {},
      to: { details: B },
      drawn: drawn('details'),
    });
    expect(r.regions.details?.blocks.map((b) => [b.id, b.from])).toEqual([
      ['venue', 'venue'],
      ['terms', 'terms'],
      ['contact', 'contact'],
    ]);
    expect(r.regions.details?.blocks[0]).toMatchObject({ text: 'Mine' });
    expect(r.dropped).toEqual(['doors']);
    expect(r.freed).toEqual([]);
  });

  it('new baseline blocks that do not fit stay candidates and are reported', () => {
    const full: RegionList = {
      blocks: Array.from({ length: 8 }, (_, i) => note(`x${i}`)),
      base: 'a'.repeat(16),
    };
    const r = run(full);
    expect(ids(r.regions.details)).toHaveLength(8);
    expect(r.notes).toEqual([
      { code: 'PAPER_BASELINE', region: 'details', ids: ['venue', 'terms', 'contact'] },
    ]);
  });

  it('an id used by another region is re-issued for the new baseline block', () => {
    const r = switchDesign({
      stored: { details: materialise(A), info: { blocks: [note('contact')] } },
      from: { details: A },
      to: { details: B },
      drawn: drawn('details', 'info'),
    });
    expect(r.regions.details?.blocks.find((b) => b.from === 'contact')?.id).toBe('note-1');
  });

  it('does not touch the input', () => {
    const l = materialise(A);
    const copy = structuredClone(l);
    run(l);
    expect(l).toEqual(copy);
  });
});
