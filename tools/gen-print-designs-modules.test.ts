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
 * Sweep 34: eight lines moved with the card back edit (#944); banner, poster and tear-stub are new.
 * Banner spacing (#1112) moved banner; the omit report (#1147) moved it again; sweep 38 aliased the removed panel slot to code (#1044).
 */
const PINNED: Record<string, string> = {
  banner: '04edbaa42ffbc43a039b50f7',
  'big-name': 'a54c7b4d404d4feff4716033',
  'crew-stub': '796c9c5d35a144f69e5a251e',
  'data-page': '1bcf25eb4e08be530f0dc8d0',
  ledger: 'fd57539e158ff0a8a3f1cfa8',
  'pass-twin': 'b7b2f1de30c4b6b5e32b164c',
  'plain-k': 'b1429ebcd25af89606d522fb',
  'portrait-frame': 'aa9e4b9c42b7596dcd3f2b51',
  poster: '3e2bd3dcd70053d69b66c2dc',
  rail: '9febf9ee78e6578298bdc578',
  'role-band': '6d1734c71257fe705f457461',
  'scan-first': '69ca2a3761cc47160ed5dcd7',
  swiss: '6396072d10be08f2e0657922',
  'tear-stub': '30c6b327119cc98a78f49d9e',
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
