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
import { ASCENT, PT } from '../layout-types.ts';
import { SAMPLE_FIELD_KEYS, sampleContent } from '../sample-content.ts';
import type { SceneLine, SceneText } from '../scene.ts';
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

const LEDGER = PRINT_DESIGNS.find((d) => d.id === 'ledger') as PrintDesign;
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

describe('ledger', () => {
  it('is registered with a frame for every card face', () => {
    expect(LEDGER).toBeDefined();
    expect(new Set(facesOf(LEDGER).map((f) => `${f.size}/${f.face}`))).toEqual(
      new Set([
        'cr80/front',
        'cr80/back',
        'cr80/solo',
        'cr80p/front',
        'cr80p/back',
        'cr80p/solo',
        ...[
          'a4',
          'atb',
          'a6',
          'dl',
          'half',
          'half-letter',
          'ledger',
          'legal',
          'letter',
          'postcard',
          'stub',
          'tabloid',
          'third-letter',
        ].map((z) => `${z}/front`),
      ]),
    );
  });

  it('keeps every kept baseline block at every size on the worst-case sample', () => {
    expect(baselineKeepIssues(LEDGER, PARTS)).toEqual([]);
  });

  it.each(SIZES)('%s: the baseline loses no keep block on the worst-case sample', (size) => {
    const lists: BlockLists = {};
    for (const f of facesOf(LEDGER).filter((q) => q.size === size))
      for (const [region, blocks] of Object.entries(f.frame.baseline ?? {}))
        lists[region as keyof BlockLists] = [
          ...(lists[region as keyof BlockLists] ?? []),
          ...(blocks as Block[]),
        ];
    const sample = worstCase(LEDGER, size, lists, PARTS, SAMPLE_FIELD_KEYS);
    expect(
      findings(sample, keepIds(...Object.values(lists))).filter(
        (f) => f.code === 'PAPER_BLOCK_KEEP',
      ),
    ).toEqual([]);
  });

  describe.each(SIZES)('%s: the maximal list on the worst-case content', (size) => {
    it('keeps every kept block on a two-sided card (back region and foot)', () => {
      const sample = worstCase(LEDGER, size, LISTS, PARTS, SAMPLE_FIELD_KEYS, { faces: 'both' });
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
      const sample = worstCase(LEDGER, size, ok, PARTS, SAMPLE_FIELD_KEYS, { faces: 'front' });
      const kept = keepIds(...Object.values(ok));
      expect(kept.size).toBe(MAX_KEEP);
      expect(findings(sample, kept).filter((f) => f.code === 'PAPER_BLOCK_KEEP')).toEqual([]);
      // One over the cap loses its keep flag at save time: the engine demotes it and reports it.
      const over: BlockLists = { ...ok, info: [one('k4', true)] };
      const demoted = worstCase(LEDGER, size, over, PARTS, SAMPLE_FIELD_KEYS, { faces: 'front' });
      expect(demoted.events.some((e) => e.event === 'demoted' && e.block === 'k4')).toBe(true);
    });

    it.each(['colour', 'mono'] as const)('is clipped nowhere (%s)', (ink) => {
      for (const faces of ['both', 'front'] as const) {
        seen.clear();
        const base = inputFor(LEDGER, size, { blocks: LISTS, ink, faces });
        layoutScene({ ...base, content: worstContent(SAMPLE_FIELD_KEYS) });
        const boxes = new Map<string, Box[][]>();
        for (const f of facesOf(LEDGER).filter((r) => r.size === size))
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

describe('ledger on the product sample', () => {
  /** The product's own sample, with a brand no other role carries, so only the brand slot can match. */
  const input = (
    size: (typeof SIZES)[number],
    faces: 'both' | 'front',
    ink = 'colour' as const,
  ) => {
    const base = inputFor(LEDGER, size, { faces, ink });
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

  it.each(SIZES)(
    '%s: every face draws a brand-bound item and the org name exactly once',
    (size) => {
      for (const faces of ['both', 'front'] as const) {
        const base = input(size, faces);
        // A title that does not carry the org name: only a brand-bound item can show it.
        const content = { ...base.content, roles: { ...base.content.roles, title: 'Night Two' } };
        const scene = layoutScene({ ...base, content });
        expect(scene.pages.length).toBeGreaterThan(0);
        for (const [i, page] of scene.pages.entries()) {
          const text = JSON.stringify(page.items);
          const count = (text.match(/Zzq Corp/gi) ?? []).length;
          expect(count, `${size} ${faces} page ${i} (${page.face}): org name count`).toBe(1);
        }
      }
    },
  );
});

describe('ledger faces on the sample: every size and face', () => {
  type Item = { type: string; size?: number; runs?: { text: string }[]; items?: Item[] };
  const flat = (items: readonly object[]): Item[] =>
    (items as Item[]).flatMap((i) => [i, ...(i.items ? flat(i.items) : [])]);
  const drawn = (i: Item) => (i.runs ?? []).map((r) => r.text).join('');
  const DOT_MM = 25.4 / 300;
  /** The type floor per stock: 6 pt on a card, 7 pt on paper (02 section 1.2 and the region rules). */
  const STOCK = {
    cr80: 'card',
    cr80p: 'card',
    half: 'half',
    'half-letter': 'half',
    atb: 'strip',
    a6: 'strip',
    dl: 'strip',
    postcard: 'strip',
    stub: 'strip',
    'third-letter': 'strip',
    a4: 'page',
    ledger: 'page',
    legal: 'page',
    letter: 'page',
    tabloid: 'page',
  } as const;
  const FLOOR = { card: 5.95, half: 6.95, strip: 6.95, page: 6.95 } as const;
  const sizes = Object.keys(STOCK) as (keyof typeof STOCK)[];
  const dots: Record<string, number> = {};
  const smallest: Record<string, number> = {};

  it('covers every size the design has', () => {
    expect(new Set(facesOf(LEDGER).map((f) => f.size))).toEqual(new Set(sizes));
  });

  it.each(sizes)('%s: nothing dropped, no ellipsis, no struck text, holder largest', (size) => {
    for (const faces of ['both', 'front'] as const)
      for (const ink of ['colour', 'mono'] as const) {
        seen.clear();
        const base = inputFor(LEDGER, size as never, { faces, ink });
        const content = sampleContent();
        const scene = layoutScene({
          ...base,
          content: { ...content, roles: { ...content.roles, brand: 'Zzq Corp' } },
        });
        for (const fit of seen)
          expect(
            fit.events.filter((e) => e.event === 'dropped' || e.event === 'overflow'),
            `${size} ${faces} ${ink}: dropped`,
          ).toEqual([]);
        expect((scene.fit ?? []).filter((e) => e.event === 'dropped')).toEqual([]);
        for (const page of scene.pages) {
          const all = flat(page.items);
          const text = all.filter((t) => t.type === 'text');
          const where = `${size} ${faces} ${ink} ${page.face}`;
          for (const t of text) expect(drawn(t), where).not.toMatch(/\+\d+ more|…|\.\.\./i);
          const box = (t: Item) => {
            const q = t as unknown as SceneText;
            const top = q.baseline - ASCENT * q.size;
            return { top, bottom: top + q.size, l: q.x, r: q.x + q.width };
          };
          const lines = all.filter((l): l is SceneLine & Item => l.type === 'line');
          const struck = lines.filter((l) =>
            text.some((t) => {
              const b = box(t);
              return l.y1 === l.y2
                ? l.y1 + l.width / 2 > b.top &&
                    l.y1 - l.width / 2 < b.bottom &&
                    l.x2 > b.l &&
                    l.x1 < b.r
                : l.x1 + l.width / 2 > b.l &&
                    l.x1 - l.width / 2 < b.r &&
                    l.y2 > b.top &&
                    l.y1 < b.bottom;
            }),
          );
          expect(struck, `${where}: rule through text`).toEqual([]);
          const hero = text.filter((t) => /Alex Morgan/.test(drawn(t)));
          if (hero.length)
            for (const t of text.filter((q) => q !== hero[0]))
              expect(hero[0]?.size ?? 0, `${where}: "${drawn(t)}"`).toBeGreaterThan(t.size ?? 0);
          expect(text.filter((t) => /Zzq Corp/i.test(drawn(t))).length, where).toBe(1);
          const min = Math.min(...text.map((t) => t.size ?? 99)) / PT;
          expect(min, where).toBeGreaterThanOrEqual(FLOOR[STOCK[size]]);
          const key = `${size}/${page.face}`;
          smallest[key] = Math.min(smallest[key] ?? 99, Math.round(min * 100) / 100);
          if (ink === 'colour') {
            const codes = all.filter((c) => c.type === 'code') as unknown as {
              module: number;
              role: string;
            }[];
            const door = codes.filter((c) => c.role === 'door');
            expect(door.length <= 1, `${where}: one door code`).toBe(true);
            if (door[0]) dots[key] = Math.round(door[0].module / DOT_MM);
          }
        }
      }
  });

  it('QR dots per face and the smallest text per face', () => {
    expect(dots).toMatchInlineSnapshot(`
      {
        "a4/front": 19,
        "a6/front": 15,
        "atb/front": 15,
        "cr80/back": 12,
        "cr80/solo": 10,
        "cr80p/back": 13,
        "cr80p/solo": 10,
        "dl/front": 15,
        "half-letter/front": 15,
        "half/front": 15,
        "ledger/front": 25,
        "legal/front": 21,
        "letter/front": 19,
        "postcard/front": 15,
        "stub/front": 15,
        "tabloid/front": 25,
        "third-letter/front": 15,
      }
    `);
    expect(smallest).toMatchInlineSnapshot(`
      {
        "a4/front": 7,
        "a6/front": 7,
        "atb/front": 7,
        "cr80/back": 6,
        "cr80/front": 6,
        "cr80/solo": 6,
        "cr80p/back": 6,
        "cr80p/front": 6,
        "cr80p/solo": 6,
        "dl/front": 7,
        "half-letter/front": 7,
        "half/front": 7,
        "ledger/front": 7,
        "legal/front": 7,
        "letter/front": 7,
        "postcard/front": 7,
        "stub/front": 7,
        "tabloid/front": 7,
        "third-letter/front": 7,
      }
    `);
  });
});
