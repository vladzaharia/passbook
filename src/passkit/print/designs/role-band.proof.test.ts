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

const BIG_NAME = PRINT_DESIGNS.find((d) => d.id === 'role-band') as PrintDesign;
const SIZES = ['cr80', 'cr80p'] as const;
const REGIONS = ['lead', 'details', 'info', 'foot'] as const;

/** Eight heavy blocks per region at their limits; three keeps in all (the face limit). */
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

type Box = { l: number; t: number; w: number; h: number };

describe('role-band', () => {
  it('is registered with a frame for every card face', () => {
    expect(BIG_NAME).toBeDefined();
    expect(new Set(facesOf(BIG_NAME).map((f) => `${f.size}/${f.face}`))).toEqual(
      new Set(['cr80/front', 'cr80/back', 'cr80/solo', 'cr80p/front', 'cr80p/back', 'cr80p/solo']),
    );
  });

  it('keeps every kept baseline block at every size on the worst-case sample', () => {
    expect(baselineKeepIssues(BIG_NAME, PARTS)).toEqual([]);
  });

  it.each(SIZES)('%s: the baseline loses no keep block on the worst-case sample', (size) => {
    const lists: BlockLists = {};
    for (const f of facesOf(BIG_NAME).filter((q) => q.size === size))
      for (const [region, blocks] of Object.entries(f.frame.baseline ?? {}))
        lists[region as keyof BlockLists] = [
          ...(lists[region as keyof BlockLists] ?? []),
          ...(blocks as Block[]),
        ];
    const sample = worstCase(BIG_NAME, size, lists, PARTS, SAMPLE_FIELD_KEYS);
    expect(
      findings(sample, keepIds(...Object.values(lists))).filter(
        (f) => f.code === 'PAPER_BLOCK_KEEP',
      ),
    ).toEqual([]);
  });

  describe.each(SIZES)('%s: the maximal list on the worst-case content', (size) => {
    it('keeps every kept block on a two-sided card (back region and foot)', () => {
      const sample = worstCase(BIG_NAME, size, LISTS, PARTS, SAMPLE_FIELD_KEYS, { faces: 'both' });
      const kept = keepIds(...Object.values(LISTS));
      expect(kept.size).toBe(MAX_KEEP);
      expect(findings(sample, kept).filter((f) => f.code === 'PAPER_BLOCK_KEEP')).toEqual([]);
    });

    it('a solo face never drops a kept block up to the keep cap of its shared region', () => {
      // Solo has one shared details region of two small boxes: it honours the keep cap there (03 3.5).
      const one = (id: string, keep: boolean): Block =>
        B({ id, kind: 'heading', text: 'Door 3', ...(keep ? { keep } : {}) });
      const ok: BlockLists = {
        lead: [one('k1', true)],
        details: [one('k2', true)],
        foot: [B({ id: 'k3', kind: 'terms', text: longText(500), keep: true })],
      };
      const sample = worstCase(BIG_NAME, size, ok, PARTS, SAMPLE_FIELD_KEYS, { faces: 'front' });
      const kept = keepIds(...Object.values(ok));
      expect(kept.size).toBe(MAX_KEEP);
      expect(findings(sample, kept).filter((f) => f.code === 'PAPER_BLOCK_KEEP')).toEqual([]);
      // One over the cap loses its keep flag at save time: the engine demotes it and reports it.
      const over: BlockLists = { ...ok, info: [one('k4', true)] };
      const demoted = worstCase(BIG_NAME, size, over, PARTS, SAMPLE_FIELD_KEYS, { faces: 'front' });
      expect(demoted.events.some((e) => e.event === 'demoted' && e.block === 'k4')).toBe(true);
    });

    it.each(['colour', 'mono'] as const)('is clipped nowhere (%s)', (ink) => {
      for (const faces of ['both', 'front'] as const) {
        seen.clear();
        const base = inputFor(BIG_NAME, size, { blocks: LISTS, ink, faces });
        layoutScene({ ...base, content: worstContent(SAMPLE_FIELD_KEYS) });
        const boxes = new Map<string, Box[][]>();
        for (const f of facesOf(BIG_NAME).filter((r) => r.size === size))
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
          expect(inside, `${size} ${faces} ${slot} ${put.block.id} outside its box`).toBe(true);
        }
      }
    });
  });
});

describe('role-band on the product sample', () => {
  /** The product's own sample, with a brand no other role carries, so only the brand slot can match. */
  const input = (
    size: (typeof SIZES)[number],
    faces: 'both' | 'front',
    ink: 'colour' | 'mono' = 'colour',
  ) => {
    const base = inputFor(BIG_NAME, size, { faces, ink });
    const content = sampleContent();
    return { ...base, content: { ...content, roles: { ...content.roles, brand: 'Zzq Corp' } } };
  };

  it.each(SIZES)(
    '%s: every face draws its whole baseline, nothing dropped or overflowing',
    (size) => {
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
        expect((scene.fit ?? []).filter((e) => e.event === 'dropped')).toEqual([]);
        const expected = faces === 'both' ? ['valid', 'contact', 'terms'] : ['valid', 'terms'];
        for (const id of expected)
          expect(drawn.has(id), `${size} ${faces}: ${id} not drawn`).toBe(true);
      }
    },
  );

  it.each(SIZES)(
    '%s: the org name is drawn once per face, from the brand on a back and the title elsewhere',
    (size) => {
      for (const faces of ['both', 'front'] as const) {
        const scene = layoutScene(input(size, faces));
        for (const [i, page] of scene.pages.entries()) {
          const text = JSON.stringify(page.items);
          const brand = /Zzq Corp/i.test(text);
          const title = /Harbour Lights: Night Two/i.test(text);
          const where = `${size} ${faces} page ${i} (${page.face})`;
          expect(page.face === 'back' ? brand && !title : title && !brand, where).toBe(true);
        }
      }
    },
  );

  describe.each(SIZES)('%s: the band', (size) => {
    type Item = { type: string; [k: string]: unknown };
    /** Front and solo faces with the pass type "Speaker" and the holder "Alex Morgan". */
    const faces = (ink: 'colour' | 'mono') =>
      (['both', 'front'] as const).map((f) => {
        const base = input(size, f, ink);
        const scene = layoutScene({
          ...base,
          content: { ...base.content, roles: { ...base.content.roles, type: 'Speaker' } },
        });
        const page = scene.pages[0];
        return { f, items: (page?.items ?? []) as unknown as Item[] };
      });
    const rects = (items: Item[]) =>
      items.filter(
        (i) =>
          i.type === 'rect' &&
          (i.w as number) >= 40 &&
          (i.h as number) >= 8 &&
          (i.h as number) < 40,
      ) as unknown as { x: number; y: number; w: number; h: number; fill: string }[];
    const word = (items: Item[], text: string) =>
      items.find(
        (i) => i.type === 'text' && (i.runs as { text: string }[]).some((r) => r.text === text),
      ) as unknown as { x: number; baseline: number; size: number; color: string } | undefined;

    it('is a block in the accent colour on every colour face, carrying the role word in paper', () => {
      for (const { f, items } of faces('colour')) {
        const band = rects(items).filter((r) => r.fill !== '#ffffff' && r.fill !== '#141414');
        expect(band.length, `${size} ${f}: no accent band`).toBe(1);
        const w = word(items, 'Speaker');
        expect(w, `${size} ${f}: no role word`).toBeDefined();
        const b = band[0] as { x: number; y: number; w: number; h: number };
        expect(w?.baseline).toBeGreaterThan(b.y);
        expect(w?.baseline).toBeLessThanOrEqual(b.y + b.h);
        expect(w?.x).toBeGreaterThanOrEqual(b.x);
        expect(w?.color).toBe('#ffffff');
      }
    });

    it('is an outlined band in mono, ruled along its lower edge, with the role word inside', () => {
      for (const { f, items } of faces('mono')) {
        const b = rects(items)[0];
        expect(b, `${size} ${f}: no band box`).toBeDefined();
        const lines = items.filter((i) => i.type === 'line') as unknown as {
          y1: number;
          x2: number;
          x1: number;
          color: string;
        }[];
        const edge = lines.find(
          (l) =>
            Math.abs(l.y1 - ((b?.y ?? 0) + (b?.h ?? 0))) < 1 && l.x2 - l.x1 >= (b?.w ?? 0) - 0.1,
        );
        expect(edge?.color, `${size} ${f}: no ink rule on the band's lower edge`).toBe('#000000');
        const w = word(items, 'Speaker');
        expect(w?.baseline).toBeGreaterThan(b?.y ?? 0);
        expect(w?.baseline).toBeLessThanOrEqual((b?.y ?? 0) + (b?.h ?? 0));
        expect(w?.color).toBe('#000000');
      }
    });

    it('is smaller than the holder, who is the largest text on every face that shows them', () => {
      for (const ink of ['colour', 'mono'] as const)
        for (const { f, items } of faces(ink)) {
          const hero = word(items, 'Alex Morgan') ?? word(items, 'Alex');
          const band = word(items, 'Speaker');
          expect(hero && band, `${size} ${f} ${ink}`).toBeTruthy();
          const sizes = items.flatMap((i) => (i.type === 'text' ? [i.size as number] : []));
          expect(hero?.size).toBe(Math.max(...sizes));
          expect(hero?.size ?? 0).toBeGreaterThan(band?.size ?? 99);
          expect(band?.size ?? 0).toBeGreaterThan(5 * 0.352778);
        }
    });
  });

  it.each(SIZES)('%s: no text on any face sets below 6 pt', (size) => {
    for (const faces of ['both', 'front'] as const) {
      const scene = layoutScene(input(size, faces));
      for (const page of scene.pages) {
        const sizes = page.items.flatMap((t) => (t.type === 'text' ? [t.size] : []));
        const min = Math.min(...sizes) / 0.352778;
        if (process.env.PRINT_MIN)
          process.stderr.write(`MIN ${size} ${faces} ${page.face} ${min.toFixed(1)}\n`);
        expect(min).toBeGreaterThanOrEqual(5.95);
      }
    }
  });
});
