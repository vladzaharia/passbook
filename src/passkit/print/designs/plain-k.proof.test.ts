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
import { PT } from '../layout-types.ts';
import { SAMPLE_FIELD_KEYS, sampleContent } from '../sample-content.ts';
import type { PrintDesign } from '../schema.ts';
import { type DoorDotsTable, expectDoorDots, expectNoTruncation } from './proof-checks.ts';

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

const PK = PRINT_DESIGNS.find((d) => d.id === 'plain-k') as PrintDesign;
const SIZES = ['cr80', 'cr80p'] as const;

const PK_DOTS: DoorDotsTable = { cr80: { solo: 11 }, cr80p: { solo: 10 } };
const one = (id: string, keep: boolean): Block =>
  B({ id, kind: 'heading', text: 'Door 3', ...(keep ? { keep } : {}) });

const REGIONS = ['lead', 'details', 'info', 'foot'] as const;
type Box = { l: number; t: number; w: number; h: number };

/** Eight heavy blocks per region at their limits; three keeps in all (the face limit). */
const maximal = (region: string): Block[] => [
  B({
    id: `${region}-k`,
    kind: 'heading',
    text: 'Door 3',
    ...(region === 'details' || region === 'lead' ? { keep: true } : {}),
  }),
  list(`${region}-l1`, 12),
  list(`${region}-l2`, 12),
  B({
    id: `${region}-c`,
    kind: 'columns',
    pairs: Array.from({ length: 8 }, (_, i) => ({ label: `Label ${i}`, text: longText(60) })),
  }),
  B({
    id: `${region}-t`,
    kind: 'terms',
    text: longText(500),
    ...(region === 'foot' ? { keep: true } : {}),
  }),
  note(`${region}-n`, longText(500)),
  B({ id: `${region}-h`, kind: 'chips', items: Array.from({ length: 8 }, (_, i) => `Chip ${i}`) }),
  note(`${region}-n2`, longText(300)),
];
const LISTS: BlockLists = Object.fromEntries(REGIONS.map((r) => [r, maximal(r)]));

type Item = {
  type: string;
  size?: number;
  runs?: { text: string }[];
  color?: string;
  width?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  fill?: unknown;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  items?: Item[];
};
const flat = (l: readonly object[]): Item[] =>
  (l as Item[]).flatMap((i) => [i, ...flat(i.items ?? [])]);
const drawn = (i: Item) => (i.runs ?? []).map((r) => r.text).join('');
/** The spine's ink cells: vertical lines 5 mm wide, as their painted rectangles. */
const cells = (items: Item[]) =>
  items
    .filter((i) => i.type === 'line' && Math.abs((i.width ?? 0) - 5) < 0.01)
    .map((i) => {
      const half = (i.width ?? 0) / 2;
      const x = (i.x1 ?? 0) - half;
      const y = Math.min(i.y1 ?? 0, i.y2 ?? 0);
      return {
        color: i.color,
        x,
        y,
        w: i.width ?? 0,
        h: Math.abs((i.y2 ?? 0) - (i.y1 ?? 0)),
      };
    });

describe('plain-k', () => {
  it('is registered with a solo frame at both card sizes', () => {
    expect(new Set(facesOf(PK).map((f) => `${f.size}/${f.face}`))).toEqual(
      new Set(['cr80/solo', 'cr80p/solo']),
    );
  });

  it('keeps every kept baseline block at every size on the worst-case sample', () => {
    expect(baselineKeepIssues(PK, PARTS)).toEqual([]);
  });

  it('is ink only: no accent fill anywhere', () => {
    for (const f of facesOf(PK))
      for (const s of f.frame.slots ?? [])
        if (s.type === 'fill') expect(s.role === 'accent').toBe(false);
  });

  describe.each(SIZES)('%s: worst-case content', (size) => {
    it('never drops a kept block up to the keep cap', () => {
      const lists: BlockLists = {
        lead: [one('k1', true)],
        details: [one('k2', true)],
        foot: [B({ id: 'k3', kind: 'terms', text: longText(500), keep: true })],
      };
      const sample = worstCase(PK, size, lists, PARTS, SAMPLE_FIELD_KEYS, { faces: 'front' });
      const kept = keepIds(...Object.values(lists));
      expect(kept.size).toBe(MAX_KEEP);
      expect(findings(sample, kept).filter((f) => f.code === 'PAPER_BLOCK_KEEP')).toEqual([]);
      const over: BlockLists = { ...lists, info: [one('k4', true)] };
      const demoted = worstCase(PK, size, over, PARTS, SAMPLE_FIELD_KEYS, { faces: 'front' });
      expect(demoted.events.some((e) => e.event === 'demoted' && e.block === 'k4')).toBe(true);
    });

    it('keeps every kept block of the maximal list (non-empty kept set)', () => {
      const sample = worstCase(PK, size, LISTS, PARTS, SAMPLE_FIELD_KEYS, { faces: 'front' });
      const kept = keepIds(...Object.values(LISTS));
      expect(kept.size).toBe(MAX_KEEP);
      expect(findings(sample, kept).filter((f) => f.code === 'PAPER_BLOCK_KEEP')).toEqual([]);
    });

    it.each(['colour', 'mono'] as const)('is clipped nowhere (%s)', (ink) => {
      seen.clear();
      const base = inputFor(PK, size, { blocks: LISTS, ink, faces: 'front' });
      layoutScene({ ...base, content: worstContent(SAMPLE_FIELD_KEYS) });
      const boxes = new Map<string, Box[][]>();
      for (const f of facesOf(PK).filter((r) => r.size === size))
        for (const s of f.frame.slots ?? [])
          if (s.type === 'region')
            boxes.set(s.id, [...(boxes.get(s.id) ?? []), (s.boxes ?? []) as Box[]]);
      const puts = [...seen].flatMap((f) => f.puts);
      expect(puts.length).toBeGreaterThan(0);
      for (const { slot, put } of puts) {
        const r = put.rect;
        const inside = (boxes.get(slot) ?? []).some((cs) => {
          const b = cs[put.cell];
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

    it.each(['colour', 'mono'] as const)('draws no block twice on the maximal list (%s)', (ink) => {
      seen.clear();
      const base = inputFor(PK, size, { blocks: LISTS, ink, faces: 'front' });
      layoutScene({ ...base, content: worstContent(SAMPLE_FIELD_KEYS) });
      for (const fit of seen) {
        const ids = fit.puts.map((p) => p.put.block.id);
        expect(new Set(ids).size, 'a block drawn twice').toBe(ids.length);
      }
    });
  });

  describe.each(SIZES)('%s: the ink spine', (size) => {
    const slots = facesOf(PK).find((f) => f.size === size)?.frame.slots ?? [];
    const expected = slots.filter((s) => s.id.startsWith('cell-')).length;

    it.each(['colour', 'mono'] as const)(
      'is drawn whole, inside the 3 mm safe zone (%s)',
      (ink) => {
        const base = inputFor(PK, size, { faces: 'front', ink });
        const scene = layoutScene({ ...base, content: sampleContent() });
        const page = scene.pages[0];
        expect(page).toBeDefined();
        const spine = cells(flat(page?.items ?? []));
        expect(expected).toBeGreaterThan(0);
        expect(spine.length).toBe(expected);
        for (const c of spine) {
          expect(c.color, `${size} ${ink}: spine cell is black`).toBe('#000000');
          expect(c.x ?? 0).toBeGreaterThanOrEqual(3);
          expect(c.y ?? 0).toBeGreaterThanOrEqual(3);
          expect((c.x ?? 0) + (c.w ?? 0)).toBeLessThanOrEqual((page?.wMm ?? 0) - 3 + 0.01);
          expect((c.y ?? 0) + (c.h ?? 0)).toBeLessThanOrEqual((page?.hMm ?? 0) - 3 + 0.01);
          // 02 1.7: no solid ink area larger than 10 x 10 mm.
          expect(c.w ?? 0).toBeLessThanOrEqual(10);
          expect(c.h ?? 0).toBeLessThanOrEqual(10);
        }
      },
    );
  });

  describe.each(SIZES)('%s: product sample', (size) => {
    const input = (ink: 'colour' | 'mono' = 'colour') => {
      const base = inputFor(PK, size, { faces: 'front', ink });
      const content = sampleContent();
      return { ...base, content: { ...content, roles: { ...content.roles, brand: 'Zzq Corp' } } };
    };

    it.each(['colour', 'mono'] as const)(
      'draws the whole baseline, nothing dropped (%s)',
      (ink) => {
        seen.clear();
        const scene = layoutScene(input(ink));
        const drawn = new Set<string>();
        for (const fit of seen) {
          const ids = fit.puts.map((p) => p.put.block.id);
          expect(new Set(ids).size, 'a block drawn twice').toBe(ids.length);
          expect(fit.events.filter((e) => e.event === 'dropped' || e.event === 'overflow')).toEqual(
            [],
          );
          for (const id of ids) drawn.add(id);
        }
        expect((scene.fit ?? []).filter((e) => e.event === 'dropped')).toEqual([]);
        for (const id of ['valid', 'venue', 'contact', 'terms'])
          expect(drawn.has(id), `${id} not drawn`).toBe(true);
      },
    );

    it('draws the brand item once, from the brand role (the title cannot satisfy it)', () => {
      const scene = layoutScene(input());
      const text = flat(scene.pages.flatMap((p) => p.items)).filter((i) => i.type === 'text');
      expect(text.filter((i) => /Zzq Corp/i.test(drawn(i)))).toHaveLength(1);
    });

    it('truncates nothing and keeps the QR dots', () => {
      const scene = layoutScene(input());
      expectNoTruncation(scene, size);
      expectDoorDots(PK_DOTS, size, scene, size);
    });

    it('draws the logo chip outline in colour and mono', () => {
      for (const ink of ['colour', 'mono'] as const) {
        const scene = layoutScene(input(ink));
        const rects = flat(scene.pages.flatMap((p) => p.items)).filter(
          (i) => i.type === 'rect' && !!(i as { stroke?: unknown }).stroke,
        );
        expect(rects.length, `${size} ${ink}: outlined chip`).toBeGreaterThan(0);
      }
    });

    it.each(['colour', 'mono'] as const)('draws no text below 6 pt (%s)', (ink) => {
      const scene = layoutScene(input(ink));
      const sizes = flat(scene.pages.flatMap((p) => p.items))
        .filter((i) => i.type === 'text')
        .map((i) => (i.size ?? 0) / PT);
      expect(sizes.length).toBeGreaterThan(0);
      for (const s of sizes) expect(s).toBeGreaterThanOrEqual(5.95);
    });
  });
});

describe('plain-k solo QR dots', () => {
  it.each([
    ['cr80', 11],
    ['cr80p', 10],
  ] as const)('%s solo draws the code at %i dots', (size, dots) => {
    const frame = facesOf(PK).find((f) => f.size === size && f.face === 'solo');
    const code = frame?.frame.slots?.find((s) => s.type === 'code');
    expect(code?.type === 'code' ? code.dots : undefined).toBe(dots);
  });
});
