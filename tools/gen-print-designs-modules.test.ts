import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PRINT_DESIGN_INDEX, PRINT_DESIGNS } from '../src/generated/print-designs.ts';
import { hasFrame } from '../src/passkit/print/frames.ts';
import { loadDesign } from '../src/passkit/print/registry.ts';
import { PAPER_SIZES } from '../src/passkit/template/paper-sizes.ts';
import { collectPrintDesigns } from './gen-print-designs.ts';

const sortKeys = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sortKeys)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([k, x]) => [k, sortKeys(x)]),
        )
      : v;
const hashOf = (d: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(sortKeys(d)))
    .digest('hex')
    .slice(0, 24);

/**
 * sha256 (first 24 hex) of the key-sorted JSON of each design, computed on origin/land/sweep-28
 * (fe9cd9dae) before the registry was split. A design edit changes its hash: update the line.
 */
const PINNED: Record<string, string> = {
  'big-name': '94b6e9e3bb35de25e129acf0',
  'crew-stub': '8cd04ce3737b22d44e5cea9c',
  'data-page': '596e5a590533fe90ae4b2470',
  ledger: '35020c6ea4f49f93fae2d5ce',
  'pass-twin': 'd006d66d72c1dd7b37a64151',
  'plain-k': 'b1429ebcd25af89606d522fb',
  'portrait-frame': 'aa9e4b9c42b7596dcd3f2b51',
  rail: '9febf9ee78e6578298bdc578',
  'role-band': 'f196157b8f8a50097cb1fc89',
  'scan-first': '5ab8ff811fa35f878ed9b1a0',
  swiss: 'a3f662df64bd5fdb0d59e3ed',
};

describe('print design modules', () => {
  const built = collectPrintDesigns();

  it('loads every design deep-equal to the one built from its design.json', async () => {
    expect(PRINT_DESIGN_INDEX.map((e) => e.id)).toEqual(built.designs.map((d) => d.id));
    for (const d of built.designs) expect(await loadDesign(d.id)).toEqual(d);
    expect(PRINT_DESIGNS).toEqual(built.designs);
  });

  it('keeps each design hash as it was before the split', async () => {
    const got: Record<string, string> = {};
    for (const d of built.designs) got[d.id] = hashOf(await loadDesign(d.id));
    expect(got).toEqual(PINNED);
  });

  it('indexes the fields the picker reads as the design has them', () => {
    for (const d of PRINT_DESIGNS) {
      const e = PRINT_DESIGN_INDEX.find((x) => x.id === d.id);
      expect(e).toMatchObject({
        name: d.name,
        aliases: d.aliases,
        rank: d.rank,
        defaultFor: d.defaultFor,
        fits: d.fits,
      });
      expect(e?.offers).toEqual(d.offers);
      expect(e?.options).toEqual(d.options);
      expect(e?.mono).toEqual(d.mono);
      expect(e?.punch).toEqual(d.punch);
    }
  });

  it('indexes what hasFrame and the picker read', () => {
    for (const d of built.designs) {
      const e = PRINT_DESIGN_INDEX.find((x) => x.id === d.id);
      expect(e?.sizes).toEqual(PAPER_SIZES.filter((s) => hasFrame(d, s)));
      expect(e?.fits).toEqual(d.fits);
      expect(e?.formats).toEqual(
        Object.fromEntries(
          Object.entries(d.formats).map(([f, spec]) => [
            f,
            {
              faces: (['front', 'back', 'solo'] as const).filter((k) => spec?.[k]),
              sizes: PAPER_SIZES.filter((s) => spec?.sizes?.[s]),
            },
          ]),
        ),
      );
    }
  });

  it('loads by alias, caches, and fails loudly on an unknown design', async () => {
    const first = PRINT_DESIGNS[0];
    if (!first) throw new Error('no designs');
    expect(await loadDesign(first.id)).toBe(await loadDesign(first.id));
    await expect(loadDesign('no-such-design')).rejects.toThrow(/unknown print design/);
    expect(await loadDesign(first.id)).toBe(first);
  });
});
