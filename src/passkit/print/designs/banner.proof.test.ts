import { describe, expect, it, vi } from 'vitest';
import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import { baselineKeepIssues } from '../blocks/baseline-fit.ts';
import type { FaceFit } from '../blocks/fit-face.ts';
import { B, list, note } from '../blocks/fit-fixtures.ts';
import { MAX_KEEP } from '../blocks/limits.ts';
import type { Block, BlockLists } from '../blocks/schema.ts';
import { findings, keepIds, longText, worstCase } from '../blocks/worst-case.ts';
import { facesOf } from '../frames.ts';
import { layoutScene } from '../layout.ts';
import { inputFor, PARTS } from '../layout-fixtures.ts';
import { SAMPLE_FIELD_KEYS, sampleContent } from '../sample-content.ts';
import type { PrintDesign } from '../schema.ts';
import { expectNoTruncation } from './proof-checks.ts';

const seen = new Set<FaceFit>();
vi.mock('../blocks/fit-face.ts', async (original) => {
  const m = await original<typeof import('../blocks/fit-face.ts')>();
  return {
    ...m,
    fitFace: (ctx: Parameters<typeof m.fitFace>[0]) => {
      const r = m.fitFace(ctx);
      seen.add(r);
      return r;
    },
  };
});

const BANNER = PRINT_DESIGNS.find((d) => d.id === 'banner') as PrintDesign;
const SIZES = [...new Set(facesOf(BANNER).map((f) => f.size))];

/** Heavy blocks in the regions every size draws; keeps only where the banner carries them. */
const maximal = (region: string): Block[] => [
  B({ id: `${region}-k`, kind: 'heading', text: 'Door 3' }),
  list(`${region}-l1`, 12),
  list(`${region}-l2`, 12),
  B({
    id: `${region}-c`,
    kind: 'columns',
    pairs: Array.from({ length: 8 }, (_, i) => ({ label: `Label ${i}`, text: longText(60) })),
  }),
  B({ id: `${region}-t`, kind: 'terms', text: longText(500) }),
  note(`${region}-n`, longText(500)),
  B({ id: `${region}-h`, kind: 'chips', items: Array.from({ length: 8 }, (_, i) => `Chip ${i}`) }),
];
const LISTS: BlockLists = Object.fromEntries(
  ['lead', 'details', 'info', 'foot'].map((r) => [r, maximal(r)]),
);

describe('banner', () => {
  it('is registered with a frame for every size', () => {
    expect(BANNER).toBeDefined();
    expect(SIZES.length).toBeGreaterThan(10);
    expect(SIZES).toEqual(expect.arrayContaining(['letter', 'half-letter', 'stub', 'cr80']));
  });

  it('keeps every kept baseline block at every size on the worst-case sample', () => {
    expect(baselineKeepIssues(BANNER, PARTS)).toEqual([]);
  });

  it.each(SIZES)('%s: the maximal list loses no kept block on the worst-case content', (size) => {
    const sample = worstCase(BANNER, size, LISTS, PARTS, SAMPLE_FIELD_KEYS, { faces: 'both' });
    const kept = keepIds(...Object.values(LISTS));
    expect(kept.size).toBeLessThanOrEqual(MAX_KEEP);
    expect(findings(sample, kept).filter((f) => f.code === 'PAPER_BLOCK_KEEP')).toEqual([]);
  });
});

describe('banner on the product sample', () => {
  /** A brand no other role carries, so only the brand slot can match. */
  const input = (size: string, faces: 'both' | 'front', ink = 'colour' as const) => {
    const base = inputFor(BANNER, size as never, { faces, ink });
    const content = sampleContent();
    return { ...base, content: { ...content, roles: { ...content.roles, brand: 'Zzq Corp' } } };
  };

  it.each(SIZES)('%s: every baseline block is drawn once, none dropped', (size) => {
    for (const faces of ['both', 'front'] as const) {
      seen.clear();
      const scene = layoutScene(input(size, faces));
      const drawn = new Set<string>();
      for (const fit of seen) {
        const ids = fit.puts.map((p) => p.put.block.id);
        expect(new Set(ids).size, `${size} ${faces}: a block drawn twice`).toBe(ids.length);
        expect(fit.events.filter((e) => e.event === 'dropped' || e.event === 'overflow')).toEqual(
          [],
        );
        for (const id of ids) drawn.add(id);
      }
      expect(drawn.size).toBeGreaterThan(0);
      expect((scene.fit ?? []).filter((e) => e.event === 'dropped')).toEqual([]);
    }
  });

  it.each(SIZES)('%s: the org name is drawn once per face and nothing is truncated', (size) => {
    for (const faces of ['both', 'front'] as const) {
      const base = input(size, faces);
      const content = { ...base.content, roles: { ...base.content.roles, title: 'Night Two' } };
      const scene = layoutScene({ ...base, content });
      expect(scene.pages.length).toBeGreaterThan(0);
      for (const [i, page] of scene.pages.entries()) {
        const count = (JSON.stringify(page.items).match(/Zzq Corp/gi) ?? []).length;
        expect(count, `${size} ${faces} page ${i} (${page.face}): org name count`).toBe(1);
      }
      expectNoTruncation(scene, `${size} ${faces}`);
    }
  });
});
