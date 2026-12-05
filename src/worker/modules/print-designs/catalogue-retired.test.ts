import { describe, expect, it } from 'vitest';
import { SIGNATURE } from '../../../passkit/print/layout-fixtures.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { listDesigns } from './catalogue.ts';

const signature: PrintDesign = {
  ...SIGNATURE,
  fits: { ...SIGNATURE.fits, only: true, blueprints: ['starter-generic'] },
};
const ask = (blueprint: string) =>
  listDesigns({ kind: 'admission', size: 'cr80', blueprint, has: [] }, [signature]).designs.map(
    (d) => d.id,
  );

describe('print design catalogue and retired blueprints', () => {
  it('offers a retired blueprint the designs of the one it folded into', () => {
    expect(ask('starter-generic')).toEqual([signature.id]);
    expect(ask('starter-poster-generic')).toEqual([signature.id]);
  });

  it('still offers an unknown blueprint nothing that is only for another', () => {
    expect(ask('starter-nope')).toEqual([]);
  });
});
