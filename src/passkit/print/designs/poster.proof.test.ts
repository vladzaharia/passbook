import { describe, expect, it, vi } from 'vitest';
import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import { baselineKeepIssues } from '../blocks/baseline-fit.ts';
import type { FaceFit } from '../blocks/fit-face.ts';
import { B, list, note } from '../blocks/fit-fixtures.ts';
import { MAX_KEEP } from '../blocks/limits.ts';
import { REGION_TOL_MM } from '../blocks/regions.ts';
import type { Block, BlockLists } from '../blocks/schema.ts';
import { findings, keepIds, longText, worstCase, worstContent } from '../blocks/worst-case.ts';
import { facesOf } from '../frames.ts';
import { layoutScene } from '../layout.ts';
import { inputFor, PARTS } from '../layout-fixtures.ts';
import { SAMPLE_FIELD_KEYS, sampleContent } from '../sample-content.ts';
import type { PrintDesign } from '../schema.ts';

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

const POSTER = PRINT_DESIGNS.find((d) => d.id === 'poster') as PrintDesign;
const PAPER = [
  'letter',
  'legal',
  'tabloid',
  'ledger',
  'a4',
  'half-letter',
  'half',
  'third-letter',
  'postcard',
  'a6',
  'dl',
  'atb',
  'stub',
] as const;
const CARDS = ['cr80', 'cr80p'] as const;
const SIZES = [...PAPER, ...CARDS] as const;
const REGIONS = ['lead', 'details', 'info', 'foot'] as const;

/** Heavy blocks per region at their limits; three keeps in all (the face limit). */
const maximal = (region: string): Block[] => [
  B({
    id: `${region}-k`,
    kind: 'heading',
    text: 'Door 3',
    ...(region === 'details' ? { keep: true } : {}),
  }),
  list(`${region}-l1`, 12, region === 'info' ? { keep: true } : {}),
  list(`${region}-l2`, 12),
  B({
    id: `${region}-t`,
    kind: 'terms',
    text: longText(500),
    ...(region === 'foot' ? { keep: true } : {}),
  }),
  note(`${region}-n`, longText(500)),
  B({ id: `${region}-h`, kind: 'chips', items: Array.from({ length: 8 }, (_, i) => `Chip ${i}`) }),
];
const LISTS: BlockLists = Object.fromEntries(REGIONS.map((r) => [r, maximal(r)]));

describe('poster', () => {
  it('is registered with a frame for every size', () => {
    expect(POSTER).toBeDefined();
    const faces = new Set(facesOf(POSTER).map((f) => f.size));
    for (const s of SIZES) expect(faces.has(s), s).toBe(true);
  });

  it('keeps every kept baseline block at every size on the worst-case sample', () => {
    expect(baselineKeepIssues(POSTER, PARTS)).toEqual([]);
  });

  describe.each(SIZES)('%s: the maximal list on the worst-case content', (size) => {
    it('keeps every kept block', () => {
      const faces = (CARDS as readonly string[]).includes(size) ? 'both' : 'front';
      const sample = worstCase(POSTER, size, LISTS, PARTS, SAMPLE_FIELD_KEYS, { faces });
      const kept = keepIds(...Object.values(LISTS));
      expect(kept.size).toBe(MAX_KEEP);
      expect(kept.size).toBeGreaterThan(0);
      // The stub's one detail box cannot hold a kept info list: a known limit, reported.
      const lost = findings(sample, kept).filter(
        (f) => f.code === 'PAPER_BLOCK_KEEP' && !(size === 'stub' && f.block === 'info-l1'),
      );
      expect(lost).toEqual([]);
    });

    it('puts every block inside its region box', () => {
      const faces = (CARDS as readonly string[]).includes(size) ? 'both' : 'front';
      seen.clear();
      const base = inputFor(POSTER, size, { blocks: LISTS, ink: 'colour', faces });
      layoutScene({ ...base, content: worstContent(SAMPLE_FIELD_KEYS) });
      type Box = { l: number; t: number; w: number; h: number };
      const boxes = new Map<string, Box[][]>();
      for (const f of facesOf(POSTER).filter((r) => r.size === size))
        for (const s of f.frame.slots ?? [])
          if (s.type === 'region')
            boxes.set(s.id, [...(boxes.get(s.id) ?? []), (s.boxes ?? []) as Box[]]);
      const puts = [...seen].flatMap((f) => f.puts);
      expect(puts.length).toBeGreaterThan(0);
      for (const { slot, put } of puts) {
        const r = put.rect;
        const inside = (boxes.get(slot) ?? []).some((cells) => {
          const b = cells[put.cell];
          return (
            !!b &&
            r.x >= b.l - REGION_TOL_MM &&
            r.x + r.w <= b.l + b.w + REGION_TOL_MM &&
            r.y >= b.t - REGION_TOL_MM &&
            r.y + r.h <= b.t + b.h + REGION_TOL_MM
          );
        });
        expect(inside, `${size} ${slot} ${put.block.id} outside its box`).toBe(true);
      }
    });
  });
});

describe('poster on the product sample', () => {
  /** A brand no other role carries, so only the brand slot can match. */
  const input = (size: (typeof SIZES)[number], faces: 'both' | 'front') => {
    const base = inputFor(POSTER, size, { faces, ink: 'colour' });
    const content = sampleContent();
    return { ...base, content: { ...content, roles: { ...content.roles, brand: 'Zzq Corp' } } };
  };
  const facesFor = (size: string) =>
    (CARDS as readonly string[]).includes(size) ? 'both' : 'front';

  it.each(SIZES)('%s: nothing dropped or overflowing, no block drawn twice', (size) => {
    seen.clear();
    const scene = layoutScene(input(size, facesFor(size)));
    for (const fit of seen) {
      const ids = fit.puts.map((p) => p.put.block.id);
      expect(new Set(ids).size, `${size}: a block drawn twice`).toBe(ids.length);
      expect(fit.events.filter((e) => e.event === 'dropped' || e.event === 'overflow')).toEqual([]);
    }
    expect((scene.fit ?? []).filter((e) => e.event === 'dropped')).toEqual([]);
  });

  it.each(SIZES)('%s: the org name is drawn once, by the brand slot', (size) => {
    const base = input(size, facesFor(size));
    const content = { ...base.content, roles: { ...base.content.roles, title: 'Night Two' } };
    const scene = layoutScene({ ...base, content });
    expect(scene.pages.length).toBeGreaterThan(0);
    for (const [i, page] of scene.pages.entries()) {
      const count = (JSON.stringify(page.items).match(/Zzq Corp/gi) ?? []).length;
      expect(count, `${size} page ${i} (${page.face}): org name count`).toBe(1);
    }
  });
});
