import { describe, expect, it } from 'vitest';
import type { BlockRegion } from '@/passkit/print/blocks/schema.ts';
import { applyOpWith } from '@/shared/designer-ops/apply.ts';
import type { RegionFaces } from '@/shared/designer-ops/apply-paper-blocks.ts';
import { code, ids, withPaper } from '@/shared/designer-ops/paper-ops-fixtures.ts';
import type { Op } from '@/shared/designer-ops/types.ts';

const REGIONS: BlockRegion[] = ['lead', 'details', 'stub', 'info', 'foot', 'cutout'];
const bases = Object.fromEntries(
  REGIONS.map((r) => [r, [{ id: `${r}-base`, kind: 'note', text: 'x' }]]),
) as never;
const cardFaces: RegionFaces = {
  lead: 'front',
  details: 'back',
  stub: 'back',
  info: 'back',
  foot: 'back',
  cutout: 'back',
};
const soloFaces: RegionFaces = Object.fromEntries(REGIONS.map((r) => [r, 'solo']));
const add = (region: string, block: object): Op => ({ op: 'paper-block-add', region, block }) as Op;
const note = (id: string, keep = false) => ({
  id,
  kind: 'note',
  text: id,
  ...(keep ? { keep } : {}),
});
const go = (d: ReturnType<typeof withPaper>, o: Op, faces: RegionFaces = cardFaces, b = bases) =>
  applyOpWith(d, o, { baselines: b, faces });

describe('adds follow what save accepts', () => {
  it('takes an admitted kind into each of the six regions', () => {
    for (const r of REGIONS) {
      const d = go(withPaper({ size: 'cr80' }), add(r, note('n1')));
      expect(ids(d, r)).toEqual([`${r}-base`, 'n1']);
    }
  });
  it('refuses an undrawn region, a kind the region bars, and a full region', () => {
    const d = withPaper({ size: 'cr80' });
    const some = { lead: [{ id: 'lead-base', kind: 'note', text: 'x' }] } as never;
    expect(code(() => go(d, add('foot', note('n1')), cardFaces, some))).toBe('PAPER_BLOCK_REGION');
    expect(code(() => go(d, add('cutout', { id: 'c1', kind: 'code', link: 'org-site' })))).toBe(
      'PAPER_BLOCK_CODE',
    );
    let full = d;
    for (let i = 0; i < 7; i++) full = go(full, add('info', note(`f${i}`)));
    expect(code(() => go(full, add('info', note('f9'))))).toBe('BLOCK_REGION_FULL');
  });
  it('refuses a code on a solo face, a second code and a third image on a face', () => {
    const d = withPaper({ size: 'cr80' });
    const c = (id: string) => ({ id, kind: 'code', link: 'org-site' });
    expect(code(() => go(d, add('details', c('c1')), soloFaces))).toBe('PAPER_BLOCK_CODE');
    const one = go(d, add('details', c('c1')));
    expect(code(() => go(one, add('info', c('c2'))))).toBe('BLOCK_INVALID');
    expect(code(() => go(one, add('lead', c('c2'))))).toBeNull();
  });
});

describe('keeps count per face', () => {
  const keeps = (d: ReturnType<typeof withPaper>, region: string, n: number, from = 0) => {
    let x = d;
    for (let i = from; i < from + n; i++) x = go(x, add(region, note(`k${region}${i}`, true)));
    return x;
  };
  it('a card allows three kept on each face and refuses a fourth on one', () => {
    let d = keeps(withPaper({ size: 'cr80' }), 'lead', 3);
    d = keeps(d, 'details', 3);
    expect(code(() => go(d, add('lead', note('k9', true))))).toBe('BLOCK_KEEP_LIMIT');
    const set = { op: 'paper-block-set', id: 'details-base', patch: { keep: true } } as Op;
    expect(code(() => go(d, set))).toBe('BLOCK_KEEP_LIMIT');
    const mv = { op: 'paper-block-move', id: 'klead0', region: 'lead', index: 0 } as Op;
    expect(code(() => go(d, mv))).toBeNull();
  });
  it('a solo card counts three across every region', () => {
    let d = keeps(withPaper({ size: 'cr80' }), 'lead', 2);
    d = go(d, add('details', note('k1', true)), soloFaces);
    expect(code(() => go(d, add('foot', note('k2', true)), soloFaces))).toBe('BLOCK_KEEP_LIMIT');
  });
});
