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

const STUB = PRINT_DESIGNS.find((d) => d.id === 'crew-stub') as PrintDesign;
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

describe('crew-stub', () => {
  it('is registered with a frame for every card face', () => {
    expect(STUB).toBeDefined();
    expect(new Set(facesOf(STUB).map((f) => `${f.size}/${f.face}`))).toEqual(
      new Set(['cr80/front', 'cr80/back', 'cr80/solo', 'cr80p/front', 'cr80p/back', 'cr80p/solo']),
    );
  });

  it('keeps every kept baseline block at every size on the worst-case sample', () => {
    expect(baselineKeepIssues(STUB, PARTS)).toEqual([]);
  });

  it.each(SIZES)('%s: the baseline loses no keep block on the worst-case sample', (size) => {
    const lists: BlockLists = {};
    for (const f of facesOf(STUB).filter((q) => q.size === size))
      for (const [region, blocks] of Object.entries(f.frame.baseline ?? {}))
        lists[region as keyof BlockLists] = [
          ...(lists[region as keyof BlockLists] ?? []),
          ...(blocks as Block[]),
        ];
    const sample = worstCase(STUB, size, lists, PARTS, SAMPLE_FIELD_KEYS);
    expect(
      findings(sample, keepIds(...Object.values(lists))).filter(
        (f) => f.code === 'PAPER_BLOCK_KEEP',
      ),
    ).toEqual([]);
  });

  describe.each(SIZES)('%s: the maximal list on the worst-case content', (size) => {
    it('keeps every kept block on a two-sided card (back region and foot)', () => {
      const sample = worstCase(STUB, size, LISTS, PARTS, SAMPLE_FIELD_KEYS, { faces: 'both' });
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
      const sample = worstCase(STUB, size, ok, PARTS, SAMPLE_FIELD_KEYS, { faces: 'front' });
      const kept = keepIds(...Object.values(ok));
      expect(kept.size).toBe(MAX_KEEP);
      expect(findings(sample, kept).filter((f) => f.code === 'PAPER_BLOCK_KEEP')).toEqual([]);
      // One over the cap loses its keep flag at save time: the engine demotes it and reports it.
      const over: BlockLists = { ...ok, info: [one('k4', true)] };
      const demoted = worstCase(STUB, size, over, PARTS, SAMPLE_FIELD_KEYS, { faces: 'front' });
      expect(demoted.events.some((e) => e.event === 'demoted' && e.block === 'k4')).toBe(true);
    });

    it.each(['colour', 'mono'] as const)('is clipped nowhere (%s)', (ink) => {
      for (const faces of ['both', 'front'] as const) {
        seen.clear();
        const base = inputFor(STUB, size, { blocks: LISTS, ink, faces });
        layoutScene({ ...base, content: worstContent(SAMPLE_FIELD_KEYS) });
        const boxes = new Map<string, Box[][]>();
        for (const f of facesOf(STUB).filter((r) => r.size === size))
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

describe('crew-stub on the product sample', () => {
  /** The product's own sample, with a brand no other role carries, so only the brand slot can match. */
  const input = (
    size: (typeof SIZES)[number],
    faces: 'both' | 'front',
    ink: 'colour' | 'mono' = 'colour',
  ) => {
    const base = inputFor(STUB, size, { faces, ink });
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

  it.each(SIZES)('%s: the org name is drawn once on every face, from the brand slot', (size) => {
    for (const faces of ['both', 'front'] as const) {
      const scene = layoutScene(input(size, faces));
      for (const [i, page] of scene.pages.entries()) {
        const text = JSON.stringify(page.items);
        const where = `${size} ${faces} page ${i} (${page.face})`;
        expect((text.match(/Zzq Corp/gi) ?? []).length, where).toBe(1);
        expect(/Harbour Lights: Night Two/i.test(text), `${where}: title drawn`).toBe(false);
      }
    }
  });

  describe.each(SIZES)('%s: the perforation', (size) => {
    type Item = { type: string; [k: string]: unknown };
    const pages = (ink: 'colour' | 'mono') =>
      (['both', 'front'] as const).flatMap((f) => {
        const base = input(size, f, ink);
        const scene = layoutScene({
          ...base,
          content: { ...base.content, roles: { ...base.content.roles, type: 'Speaker' } },
        });
        return scene.pages.map((p) => ({ f, face: p.face, items: p.items as unknown as Item[] }));
      });
    const word = (items: Item[], text: string) =>
      items.find(
        (i) => i.type === 'text' && (i.runs as { text: string }[]).some((r) => r.text === text),
      ) as unknown as { size: number } | undefined;

    it.each(['colour', 'mono'] as const)(
      'draws a dashed tear line with two notches on every face (%s)',
      (ink) => {
        for (const { f, face, items } of pages(ink)) {
          const dashed = items.filter((i) => i.type === 'line' && Array.isArray(i.dash));
          expect(dashed.length, `${size} ${f} ${face} ${ink}: no tear line`).toBe(1);
          const line = dashed[0] as unknown as {
            x1: number;
            x2: number;
            y1: number;
            y2: number;
            color: string;
          };
          expect(Math.hypot(line.x2 - line.x1, line.y2 - line.y1)).toBeGreaterThan(20);
          if (ink === 'mono') expect(line.color).toBe('#000000');
          const notches = items.filter((i) => i.type === 'path');
          expect(notches.length, `${size} ${f} ${face} ${ink}: notches`).toBe(2);
        }
      },
    );

    it('keeps the code and the typed code on the stub side of the line, away from the main panel text', () => {
      for (const { f, face, items } of pages('colour')) {
        if (face === 'front') continue;
        const line = items.find((i) => i.type === 'line' && Array.isArray(i.dash)) as unknown as {
          x1: number;
          x2: number;
          y1: number;
        };
        const qr = items.find((i) => i.type === 'code') as unknown as {
          x: number;
          y: number;
          w: number;
          h: number;
        };
        expect(qr, `${size} ${f} ${face}: no code`).toBeDefined();
        if (Math.abs(line.x1 - line.x2) < 0.01) {
          // vertical line (landscape): the code sits on one side of it.
          expect(qr.x + qr.w <= line.x1 || qr.x >= line.x1, `${size} ${f} ${face}`).toBe(true);
        } else expect(qr.y + qr.h <= line.y1 || qr.y >= line.y1, `${size} ${f} ${face}`).toBe(true);
      }
    });

    it('sets the holder largest on every face that shows them', () => {
      for (const ink of ['colour', 'mono'] as const)
        for (const { f, face, items } of pages(ink)) {
          if (face === 'back') continue;
          const hero = word(items, 'Alex Morgan') ?? word(items, 'Alex');
          const role = word(items, 'Speaker') ?? word(items, 'SPEAKER');
          expect(hero && role, `${size} ${f} ${face} ${ink}`).toBeTruthy();
          const sizes = items.flatMap((i) => (i.type === 'text' ? [i.size as number] : []));
          expect(hero?.size).toBe(Math.max(...sizes));
          expect(hero?.size ?? 0).toBeGreaterThan(role?.size ?? 99);
        }
    });
  });

  it.each(SIZES)('%s: a 25-character role is drawn whole and the holder stays largest', (size) => {
    const role = 'Technical crew, all stages';
    for (const faces of ['both', 'front'] as const) {
      const base = input(size, faces);
      const scene = layoutScene({
        ...base,
        content: { ...base.content, roles: { ...base.content.roles, type: role } },
      });
      for (const page of scene.pages) {
        if (page.face === 'back') continue;
        const texts = page.items.flatMap((t) => (t.type === 'text' ? [t] : []));
        const words = texts
          .flatMap((t) => t.runs.map((r) => r.text))
          .join(' ')
          .toUpperCase()
          .replace(/\s+/g, ' ');
        const where = `${size} ${faces} ${page.face}`;
        expect(words, where).toContain('TECHNICAL CREW, ALL');
        expect(words, where).toContain('STAGES');
        expect(words, where).not.toContain('…');
        const hero = texts.find((t) => t.runs.some((r) => r.text.startsWith('Alex')));
        expect(hero, where).toBeDefined();
        expect(hero?.size, where).toBe(Math.max(...texts.map((t) => t.size)));
      }
    }
  });

  it.each(SIZES)('%s: no sample face draws a "+N more" summary', (size) => {
    for (const faces of ['both', 'front'] as const)
      for (const ink of ['colour', 'mono'] as const) {
        const scene = layoutScene(input(size, faces, ink));
        for (const page of scene.pages)
          expect(JSON.stringify(page.items), `${size} ${faces} ${ink} ${page.face}`).not.toMatch(
            /\+\d+ more/,
          );
      }
  });

  it.each(SIZES)(
    '%s: the mono main panel keeps a heavy foot rule and an outlined logo chip',
    (size) => {
      type Item = { type: string; [k: string]: unknown };
      for (const faces of ['both', 'front'] as const) {
        const scene = layoutScene(input(size, faces, 'mono'));
        for (const page of scene.pages) {
          const items = page.items as unknown as Item[];
          const heavy = items.filter(
            (i) =>
              i.type === 'line' &&
              !Array.isArray(i.dash) &&
              (i.color as string) === '#000000' &&
              (i.width as number) >= 0.7 &&
              Math.abs((i.y1 as number) - (i.y2 as number)) < 0.01,
          );
          if (page.face !== 'back')
            expect(
              heavy.length,
              `${size} ${faces} ${page.face}: no heavy foot rule`,
            ).toBeGreaterThan(0);
          const chip = items.filter(
            (i) =>
              i.type === 'rect' &&
              (i.w as number) < 10 &&
              (i.h as number) < 10 &&
              (i.stroke as { width: number } | undefined)?.width !== undefined,
          );
          expect(chip.length, `${size} ${faces} ${page.face}: no outlined chip`).toBeGreaterThan(0);
        }
      }
    },
  );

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
