import { describe, expect, it } from 'vitest';
import { BLOCK_REGIONS } from './blocks/schema.ts';
import type { Placed } from './frames.ts';
import { declarationsOf, fingerprint, resolveRegion } from './region-decl.ts';
import type { Frame } from './schema.ts';

const slot = (region: string) =>
  ({ slot: { id: `r-${region}`, type: 'region', region } }) as unknown as Placed;
const frame = (regions: Frame['regions']): Frame => ({ slots: [], regions }) as unknown as Frame;

describe('declarationsOf', () => {
  it('reads slots, aliases and none, and lists a repeat', () => {
    const d = declarationsOf(
      [slot('details'), slot('details')],
      frame({ stub: 'details', cutout: 'none' }),
    );
    expect(fingerprint(d.byRegion.get('details'))).toBe('box');
    expect(fingerprint(d.byRegion.get('stub'))).toBe('alias:details');
    expect(fingerprint(d.byRegion.get('cutout'))).toBe('none');
    expect(fingerprint(d.byRegion.get('lead'))).toBe('missing');
    expect(d.repeated).toEqual(['details']);
  });

  it('is the same in any slot or key order', () => {
    const a = declarationsOf(
      [slot('info'), slot('lead')],
      frame({ stub: 'details', cutout: 'none', foot: 'info' }),
    );
    const b = declarationsOf(
      [slot('lead'), slot('info')],
      frame({ foot: 'info', cutout: 'none', stub: 'details' }),
    );
    expect([...a.byRegion.keys()]).toEqual([...b.byRegion.keys()]);
    expect([...a.byRegion.keys()]).toEqual(BLOCK_REGIONS.filter((r) => a.byRegion.has(r)));
  });
});

describe('resolveRegion', () => {
  const of = (slots: string[], regions: Frame['regions']) =>
    declarationsOf(slots.map(slot), frame(regions)).byRegion;

  it('follows an alias to the region that has the boxes', () => {
    expect(resolveRegion(of(['details'], { stub: 'details' }), 'stub')).toEqual({
      ok: true,
      region: 'details',
      hops: 1,
    });
    expect(resolveRegion(of(['details'], {}), 'details')).toEqual({
      ok: true,
      region: 'details',
      hops: 0,
    });
  });

  it('refuses none, an undeclared target and a cycle', () => {
    expect(resolveRegion(of([], { stub: 'lead', lead: 'none' }), 'stub')).toMatchObject({
      ok: false,
      why: 'none',
    });
    expect(resolveRegion(of([], { stub: 'info' }), 'stub')).toMatchObject({
      ok: false,
      why: 'undeclared',
    });
    expect(resolveRegion(of([], { stub: 'info', info: 'stub' }), 'stub')).toMatchObject({
      ok: false,
      why: 'cycle',
    });
  });
});
