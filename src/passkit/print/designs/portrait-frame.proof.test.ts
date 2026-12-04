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

const PF = PRINT_DESIGNS.find((d) => d.id === 'portrait-frame') as PrintDesign;
const SIZES = ['cr80', 'cr80p'] as const;

const PF_DOTS: DoorDotsTable = {
  cr80: { back: 13, solo: 11 },
  cr80p: { back: 13, solo: 10 },
};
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

describe('portrait-frame', () => {
  it('is registered with a frame for every card face', () => {
    expect(PF).toBeDefined();
    expect(new Set(facesOf(PF).map((f) => `${f.size}/${f.face}`))).toEqual(
      new Set(['cr80/front', 'cr80/back', 'cr80/solo', 'cr80p/front', 'cr80p/back', 'cr80p/solo']),
    );
  });

  it('keeps every kept baseline block at every size on the worst-case sample', () => {
    expect(baselineKeepIssues(PF, PARTS)).toEqual([]);
  });

  it.each(SIZES)('%s: the baseline loses no keep block on the worst-case sample', (size) => {
    const lists: BlockLists = {};
    for (const f of facesOf(PF).filter((q) => q.size === size))
      for (const [region, blocks] of Object.entries(f.frame.baseline ?? {}))
        lists[region as keyof BlockLists] = [
          ...(lists[region as keyof BlockLists] ?? []),
          ...(blocks as Block[]),
        ];
    const sample = worstCase(PF, size, lists, PARTS, SAMPLE_FIELD_KEYS);
    expect(
      findings(sample, keepIds(...Object.values(lists))).filter(
        (f) => f.code === 'PAPER_BLOCK_KEEP',
      ),
    ).toEqual([]);
  });

  describe.each(SIZES)('%s: the maximal list on the worst-case content', (size) => {
    it('keeps every kept block on a two-sided card (back region and foot)', () => {
      const sample = worstCase(PF, size, LISTS, PARTS, SAMPLE_FIELD_KEYS, { faces: 'both' });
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
      const sample = worstCase(PF, size, ok, PARTS, SAMPLE_FIELD_KEYS, { faces: 'front' });
      const kept = keepIds(...Object.values(ok));
      expect(kept.size).toBe(MAX_KEEP);
      expect(findings(sample, kept).filter((f) => f.code === 'PAPER_BLOCK_KEEP')).toEqual([]);
      // One over the cap loses its keep flag at save time: the engine demotes it and reports it.
      const over: BlockLists = { ...ok, info: [one('k4', true)] };
      const demoted = worstCase(PF, size, over, PARTS, SAMPLE_FIELD_KEYS, { faces: 'front' });
      expect(demoted.events.some((e) => e.event === 'demoted' && e.block === 'k4')).toBe(true);
    });

    it.each(['colour', 'mono'] as const)('is clipped nowhere (%s)', (ink) => {
      for (const faces of ['both', 'front'] as const) {
        seen.clear();
        const base = inputFor(PF, size, { blocks: LISTS, ink, faces });
        layoutScene({ ...base, content: worstContent(SAMPLE_FIELD_KEYS) });
        const boxes = new Map<string, Box[][]>();
        for (const f of facesOf(PF).filter((r) => r.size === size))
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

describe('portrait-frame on the product sample', () => {
  /** The product's own sample, with a brand no other role carries, so only the brand slot can match. */
  const input = (
    size: (typeof SIZES)[number],
    faces: 'both' | 'front',
    ink: 'colour' | 'mono' = 'colour',
  ) => {
    const base = inputFor(PF, size, { faces, ink });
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
        const expected =
          faces === 'both'
            ? ['role', 'valid', 'facts', 'contact', 'terms']
            : ['role', 'valid', 'terms'];
        for (const id of expected)
          expect(drawn.has(id), `${size} ${faces}: ${id} not drawn`).toBe(true);
      }
    },
  );

  type Item = { type: string; size?: number; runs?: { text: string }[] };
  const texts = (items: readonly object[]): Item[] =>
    (items as Item[]).flatMap((i) => {
      const inner = (i as { items?: object[] }).items;
      return [i, ...(inner ? texts(inner) : [])];
    });
  const drawn = (i: Item) => (i.runs ?? []).map((r) => r.text).join('');

  it.each(SIZES)('%s: no sample face is truncated and the QR keeps its dots', (size) => {
    for (const faces of ['both', 'front'] as const) {
      const scene = layoutScene(input(size, faces));
      expectNoTruncation(scene, `${size} ${faces}`);
      expectDoorDots(PF_DOTS, size, scene, `${size} ${faces}`);
    }
  });

  it('the rotated brand kicker on the portrait back wraps without an ellipsis on worst-case content', () => {
    const base = inputFor(PF, 'cr80p', { faces: 'both' });
    const scene = layoutScene({ ...base, content: worstContent(SAMPLE_FIELD_KEYS) });
    const back = scene.pages.find((p) => p.face === 'back');
    const kicker = texts(back?.items ?? []).filter((t) => /^WWMM/.test(drawn(t)));
    expect(kicker.length).toBeGreaterThan(0);
    for (const t of kicker) expect(drawn(t)).not.toMatch(/…/);
  });

  it.each(SIZES)('%s: every face draws the brand once, from the brand role', (size) => {
    for (const faces of ['both', 'front'] as const) {
      const scene = layoutScene(input(size, faces));
      for (const [i, page] of scene.pages.entries()) {
        const text = texts(page.items).filter((t) => t.type === 'text');
        // The title carries "Harbour Lights"; only the brand role carries "Zzq Corp".
        const hits = text.filter((t) => /Zzq Corp/i.test(drawn(t)));
        expect(hits.length, `${size} ${faces} page ${i} (${page.face}): brand item`).toBe(1);
        expect(
          text.filter((t) => /Harbour Lights/i.test(drawn(t))),
          `${size} ${faces} page ${i}: the title is drawn beside the brand`,
        ).toEqual([]);
      }
    }
  });

  it.each(SIZES)('%s: the holder name is the largest text on the faces that show it', (size) => {
    const shown = [
      ...layoutScene(input(size, 'both')).pages.filter((p) => p.face === 'front'),
      ...layoutScene(input(size, 'front')).pages,
    ];
    expect(shown.length).toBeGreaterThan(0);
    for (const page of shown) {
      const text = texts(page.items).filter((t) => t.type === 'text');
      const hero = text.filter((t) => /Alex Morgan/.test(drawn(t)));
      expect(hero.length, `${size} ${page.face}: holder drawn`).toBe(1);
      const heroSize = hero[0]?.size ?? 0;
      for (const t of text.filter((q) => q !== hero[0]))
        expect(heroSize, `${size} ${page.face}: "${drawn(t)}"`).toBeGreaterThan(t.size ?? 0);
    }
  });

  it.each(SIZES)('%s: no text on any face sets below 6 pt', (size) => {
    for (const faces of ['both', 'front'] as const)
      for (const ink of ['colour', 'mono'] as const) {
        const scene = layoutScene(input(size, faces, ink));
        for (const page of scene.pages) {
          const sizes = texts(page.items).flatMap((t) => (t.type === 'text' ? [t.size ?? 0] : []));
          expect(sizes.length).toBeGreaterThan(0);
          expect(
            Math.min(...sizes) / PT,
            `${size} ${faces} ${ink} ${page.face}`,
          ).toBeGreaterThanOrEqual(5.95);
        }
      }
  });
});

describe('portrait-frame photo', () => {
  const items = (size: (typeof SIZES)[number], photo: boolean) => {
    const base = inputFor(PF, size, { faces: 'front' });
    const scene = layoutScene({
      ...base,
      content: sampleContent(),
      images: { ...base.images, photo: photo ? 'photo' : undefined },
    });
    return scene.pages.flatMap((p) => p.items);
  };

  it.each(SIZES)('%s: no photo leaves the ring and silhouette placeholder', (size) => {
    const without = items(size, false);
    const withPhoto = items(size, true);
    expect(JSON.stringify(without)).not.toContain('"ref":"photo"');
    expect(JSON.stringify(withPhoto)).toContain('"ref":"photo"');
    // The placeholder is four rounded fills (ring, ground, head, shoulders) under where the photo goes.
    const rounded = (list: object[]) =>
      list.filter((i) => 'radius' in i && Number((i as { radius: number }).radius) > 1).length;
    expect(rounded(without)).toBeGreaterThanOrEqual(4);
  });
  it.each(SIZES)(
    '%s: the photo is drawn inside the frame ring on the faces that show it',
    (size) => {
      type Clip = {
        type: string;
        ref?: string;
        x: number;
        y: number;
        w: number;
        h: number;
        items?: Clip[];
      };
      const flat = (l: Clip[]): Clip[] => l.flatMap((i) => [i, ...flat(i.items ?? [])]);
      const draw = (faces: 'both' | 'front') => {
        const base = inputFor(PF, size, { faces });
        return layoutScene({
          ...base,
          content: sampleContent(),
          images: { ...base.images, photo: 'photo' },
        });
      };
      const scenes = { front: draw('both'), solo: draw('front') };
      for (const face of ['front', 'solo'] as const) {
        const frame = facesOf(PF).find((f) => f.size === size && f.face === face);
        const ring = (frame?.frame.slots ?? []).find((s) => s.id === 'ring');
        const box = (ring as { box: Box } | undefined)?.box;
        expect(box, `${size} ${face}: a ring slot`).toBeDefined();
        const page = scenes[face].pages.find((p) => p.face === face);
        const images = flat((page?.items ?? []) as Clip[]).filter(
          (i) => i.type === 'image' && i.ref === 'photo',
        );
        expect(images.length, `${size} ${face}: a photo is drawn`).toBe(1);
        const im = images[0] as Clip;
        const b = box as Box;
        const e = REGION_TOL_MM;
        expect(im.x).toBeGreaterThanOrEqual(b.l - e);
        expect(im.y).toBeGreaterThanOrEqual(b.t - e);
        expect(im.x + im.w).toBeLessThanOrEqual(b.l + b.w + e);
        expect(im.y + im.h).toBeLessThanOrEqual(b.t + b.h + e);
      }
    },
  );
});

describe('portrait-frame solo QR dots', () => {
  it.each([
    ['cr80', 11],
    ['cr80p', 10],
  ] as const)('%s solo draws the code at %i dots', (size, dots) => {
    const frame = facesOf(PF).find((f) => f.size === size && f.face === 'solo');
    const code = frame?.frame.slots?.find((s) => s.type === 'code');
    expect(code?.type === 'code' ? code.dots : undefined).toBe(dots);
  });
});
