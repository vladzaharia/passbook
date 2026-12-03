import { describe, expect, it, vi } from 'vitest';
import type { PaperSize } from '../../template/paper-sizes.ts';
import { facesOf } from '../frames.ts';
import { layoutScene } from '../layout.ts';
import { inputFor, PARTS, REGIONS } from '../layout-fixtures.ts';
import type { FaceFit } from './fit-face.ts';
import { B, list, note } from './fit-fixtures.ts';
import { BLOCK_REGIONS } from './limits.ts';
import { allowedKinds, regionStock } from './regions.ts';
import type { Block, BlockLists } from './schema.ts';
import { findings, keepIds, longText, worstCase } from './worst-case.ts';

const seen = new Set<FaceFit>();
vi.mock('./fit-face.ts', async (original) => {
  const m = await original<typeof import('./fit-face.ts')>();
  return {
    ...m,
    fitFace: (ctx: Parameters<typeof m.fitFace>[0]) => {
      const r = m.fitFace(ctx);
      seen.add(r);
      return r;
    },
  };
});

const SIZES = [...new Set(facesOf(REGIONS).map((f) => f.size))] as PaperSize[];
const CJK = '長'.repeat(500);
const LATIN = 'W'.repeat(200);

/** A kept block of each text kind that binds a field, beside blocks that compete for the room. */
const KEPT: [string, Block][] = [
  ['note', B({ id: 'k', kind: 'note', text: '{{fields.about}}', keep: true })],
  ['heading', B({ id: 'k', kind: 'heading', text: '{{fields.about}}', keep: true })],
  ['field', B({ id: 'k', kind: 'field', label: 'Ref', text: '{{fields.about}}', keep: true })],
  ['terms', B({ id: 'k', kind: 'terms', keep: true })],
  ['list', B({ id: 'k', kind: 'list', role: 'bring', keep: true })],
];
const NOISE = (region: string): Block[] => [
  list(`${region}-l`, 12),
  note(`${region}-n`, longText(500)),
  B({ id: `${region}-t`, kind: 'terms', text: longText(500) }),
];

describe('a kept block with data far beyond the sample', () => {
  it.each(
    SIZES.flatMap((size) =>
      KEPT.flatMap(([kind, block]) =>
        (
          [
            ['500 CJK', CJK],
            ['200 Latin', LATIN],
          ] as const
        ).map(([long, value]) => [size, kind, long, block, value] as const),
      ),
    ),
  )('%s %s %s: drawn, an ellipsis at most', (size, _kind, _long, block, value) => {
    const lists: BlockLists = { details: [block, ...NOISE('details')], info: NOISE('info') };
    const base = inputFor(REGIONS, size, { blocks: lists });
    const scene = layoutScene({
      ...base,
      content: {
        ...base.content,
        roles: { ...base.content.roles, terms: value, bring: [value, value, value] },
        fields: { about: value },
      },
    });
    const lost = (scene.fit ?? []).filter(
      (e) => e.block === 'k' && (e.event === 'dropped' || e.event === 'overflow'),
    );
    expect(lost).toEqual([]);
  });
});

/** Every kind a block may be kept as, one block each, with the data that makes it long. */
const EVERY: Record<string, Block> = {
  note: B({ id: 'k', kind: 'note', text: '{{fields.about}}', keep: true }),
  heading: B({ id: 'k', kind: 'heading', text: '{{fields.about}}', keep: true }),
  field: B({ id: 'k', kind: 'field', label: 'Ref', text: '{{fields.about}}', keep: true }),
  terms: B({ id: 'k', kind: 'terms', keep: true }),
  list: B({ id: 'k', kind: 'list', role: 'bring', keep: true }),
  columns: B({ id: 'k', kind: 'columns', source: 'fields', keep: true }),
  image: B({ id: 'k', kind: 'image', slot: 'print-image-1', keep: true }),
  logo: B({ id: 'k', kind: 'logo', keep: true }),
  code: B({ id: 'k', kind: 'code', link: 'org-site', keep: true }),
};
// An image or logo that cannot fit is left out, not clipped; columns at the card foot do the same
// (overflow). Each is drawn whole or reported as lost, never silently missing.
const NEVER_CLIPPED = new Set(['columns', 'image', 'logo', 'code']);

describe('a kept block of every kind, in every region that admits it, at every size', () => {
  // The admit table: a face's region slot takes a kind when its `allow` list, else the stock's, names it.
  const admitted = new Set<string>();
  for (const f of facesOf(REGIONS))
    for (const sl of f.frame.slots ?? [])
      if (sl.type === 'region')
        for (const k of sl.allow ?? allowedKinds(sl.region, regionStock(f.format, f.face)))
          admitted.add(`${f.size}|${sl.region}|${k}`);
  const cases = SIZES.flatMap((size) =>
    BLOCK_REGIONS.flatMap((region) =>
      Object.entries(EVERY)
        .filter(([kind]) => admitted.has(`${size}|${region}|${kind}`))
        .map(([kind, block]) => [size, region, kind, block] as const),
    ),
  );
  it('covers every kind', () =>
    expect(new Set(cases.map((c) => c[2]))).toEqual(new Set(Object.keys(EVERY))));

  it.each(cases)('%s %s %s', (size, region, kind, block) => {
    seen.clear();
    const lists: BlockLists = { [region]: [block, ...NOISE(region).slice(0, 3)] };
    const sample = worstCase(REGIONS, size, lists, PARTS, ['about']);
    const drawn = [...seen].some((f) => f.puts.some((p) => p.put.block.id === 'k'));
    const keep = findings(sample, keepIds(...Object.values(lists)), new Set(['k'])).some(
      (f) => f.code === 'PAPER_BLOCK_KEEP',
    );
    if (NEVER_CLIPPED.has(kind)) expect(drawn || keep, 'neither drawn nor reported').toBe(true);
    else expect(drawn, 'a kept text block must be drawn').toBe(true);
  });
});
