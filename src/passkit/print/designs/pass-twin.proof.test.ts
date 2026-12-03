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

const TWIN = PRINT_DESIGNS.find((d) => d.id === 'pass-twin') as PrintDesign;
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

describe('pass-twin', () => {
  it('is registered with a frame for every card face', () => {
    expect(TWIN).toBeDefined();
    expect(new Set(facesOf(TWIN).map((f) => `${f.size}/${f.face}`))).toEqual(
      new Set(['cr80/front', 'cr80/back', 'cr80/solo', 'cr80p/front', 'cr80p/back', 'cr80p/solo']),
    );
  });

  it('keeps every kept baseline block at every size on the worst-case sample', () => {
    expect(baselineKeepIssues(TWIN, PARTS)).toEqual([]);
  });

  it.each(SIZES)('%s: the baseline loses no keep block on the worst-case sample', (size) => {
    const lists: BlockLists = {};
    for (const f of facesOf(TWIN).filter((q) => q.size === size))
      for (const [region, blocks] of Object.entries(f.frame.baseline ?? {}))
        lists[region as keyof BlockLists] = [
          ...(lists[region as keyof BlockLists] ?? []),
          ...(blocks as Block[]),
        ];
    const sample = worstCase(TWIN, size, lists, PARTS, SAMPLE_FIELD_KEYS);
    expect(
      findings(sample, keepIds(...Object.values(lists))).filter(
        (f) => f.code === 'PAPER_BLOCK_KEEP',
      ),
    ).toEqual([]);
  });

  describe.each(SIZES)('%s: the maximal list on the worst-case content', (size) => {
    it('keeps every kept block on a two-sided card (back region and foot)', () => {
      const sample = worstCase(TWIN, size, LISTS, PARTS, SAMPLE_FIELD_KEYS, {
        faces: 'both',
      });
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
      const sample = worstCase(TWIN, size, ok, PARTS, SAMPLE_FIELD_KEYS, { faces: 'front' });
      const kept = keepIds(...Object.values(ok));
      expect(kept.size).toBe(MAX_KEEP);
      expect(findings(sample, kept).filter((f) => f.code === 'PAPER_BLOCK_KEEP')).toEqual([]);
      // One over the cap loses its keep flag at save time: the engine demotes it and reports it.
      const over: BlockLists = { ...ok, info: [one('k4', true)] };
      const demoted = worstCase(TWIN, size, over, PARTS, SAMPLE_FIELD_KEYS, {
        faces: 'front',
      });
      expect(demoted.events.some((e) => e.event === 'demoted' && e.block === 'k4')).toBe(true);
    });

    it.each(['colour', 'mono'] as const)('is clipped nowhere (%s)', (ink) => {
      for (const faces of ['both', 'front'] as const) {
        seen.clear();
        const base = inputFor(TWIN, size, { blocks: LISTS, ink, faces });
        layoutScene({ ...base, content: worstContent(SAMPLE_FIELD_KEYS) });
        const boxes = new Map<string, Box[][]>();
        for (const f of facesOf(TWIN).filter((r) => r.size === size))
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

describe('pass-twin on the product sample', () => {
  /** The product's own sample, with a brand no other role carries, so only the brand slot can match. */
  const input = (
    size: (typeof SIZES)[number],
    faces: 'both' | 'front',
    ink: 'colour' | 'mono' = 'colour',
  ) => {
    const base = inputFor(TWIN, size, { faces, ink });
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
    '%s: the org name is drawn exactly once on every face, from the brand slot',
    (size) => {
      for (const faces of ['both', 'front'] as const) {
        const scene = layoutScene(input(size, faces));
        for (const [i, page] of scene.pages.entries()) {
          const hits = (JSON.stringify(page.items).match(/Zzq/gi) ?? []).length;
          expect(hits, `${size} ${faces} page ${i} (${page.face})`).toBe(1);
        }
      }
    },
  );

  it.each(SIZES)('%s: the hero steps down for a long name', (size) => {
    const sizeOf = (holder: string) => {
      const base = input(size, 'front');
      const scene = layoutScene({
        ...base,
        content: { ...base.content, roles: { ...base.content.roles, holder } },
      });
      const first = holder.split(' ')[0] ?? '';
      const sizes = (scene.pages[0]?.items ?? []).flatMap((t) =>
        t.type === 'text' && t.runs.some((r) => r.text.includes(first)) ? [t.size] : [],
      );
      expect(sizes.length, `${holder} not drawn`).toBeGreaterThan(0);
      return Math.max(...sizes);
    };
    expect(sizeOf('Alex Morgan') / 0.352778).toBeGreaterThanOrEqual(14);
    expect(sizeOf('Li Wu')).toBeGreaterThanOrEqual(sizeOf('Alex Morgan'));
    expect(sizeOf('Alex Morgan')).toBeGreaterThan(sizeOf('Alexandrina Montgomery-Whitfield'));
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

  it.each(SIZES)('%s: no sample text is cut with an ellipsis or a "+N more"', (size) => {
    for (const faces of ['both', 'front'] as const) {
      const scene = layoutScene(input(size, faces));
      for (const page of scene.pages) {
        const text = page.items
          .flatMap((t) => (t.type === 'text' ? t.runs.map((r) => r.text) : []))
          .join(' ');
        expect(text).not.toContain('\u2026');
        expect(text).not.toMatch(/\+\d+ more/);
      }
    }
  });

  it.each(SIZES)('%s: the holder name is the largest text on every face that shows it', (size) => {
    for (const faces of ['both', 'front'] as const) {
      const scene = layoutScene(input(size, faces));
      for (const page of scene.pages) {
        const texts = page.items.flatMap((t) => (t.type === 'text' ? [t] : []));
        const hero = texts.find((t) => t.runs.some((r) => r.text.includes('Alex')));
        if (!hero) continue;
        expect(hero.size).toBeGreaterThanOrEqual(Math.max(...texts.map((t) => t.size)) - 1e-6);
      }
    }
  });

  /** Dots per module of the door code on each face: a regression to a smaller code fails here. */
  const DOTS: Record<(typeof SIZES)[number], { both: number; front: number }> = {
    cr80: { both: 12, front: 12 },
    cr80p: { both: 12, front: 12 },
  };
  const dotsOf = (size: (typeof SIZES)[number], faces: 'both' | 'front') => {
    const scene = layoutScene(input(size, faces));
    return scene.pages.flatMap((p) =>
      p.items.flatMap((i) => (i.type === 'code' ? [Math.round(i.module / (25.4 / 300))] : [])),
    );
  };
  it.each(SIZES)('%s: the door code is as large as the face allows', (size) => {
    expect(dotsOf(size, 'both')).toEqual([DOTS[size].both]);
    expect(dotsOf(size, 'front')).toEqual([DOTS[size].front]);
  });

  it.each(SIZES)('%s: the role is set whole on every face that shows it, long or short', (size) => {
    for (const faces of ['both', 'front'] as const) {
      for (const type of ['General admission', 'Technical crew, all stages']) {
        const base = input(size, faces);
        const scene = layoutScene({
          ...base,
          content: { ...base.content, roles: { ...base.content.roles, type } },
        });
        for (const page of scene.pages) {
          const text = page.items
            .flatMap((t) => (t.type === 'text' ? t.runs.map((r) => r.text) : []))
            .join(' ');
          if (!text.includes('Alex')) continue;
          for (const word of type.split(' '))
            expect(text, `${size} ${faces} ${page.face}: ${type}`).toContain(word);
          expect(text, `${size} ${faces} ${page.face}`).not.toContain('\u2026');
        }
      }
    }
  });

  /** The inner card, the twin of the wallet pass: one rounded outlined rect, the same on every face of a size. */
  it.each(SIZES)('%s: the inner card is on every face at the same height', (size) => {
    for (const ink of ['colour', 'mono'] as const) {
      const heights = new Set<number>();
      for (const faces of ['both', 'front'] as const) {
        const scene = layoutScene(input(size, faces, ink));
        for (const page of scene.pages) {
          const cards = page.items.flatMap((i) =>
            i.type === 'rect' && i.radius && i.radius >= 2 && i.stroke && i.stroke.width >= 0.35
              ? [i]
              : [],
          );
          expect(cards.length, `${size} ${ink} ${faces} ${page.face}: inner card missing`).toBe(1);
          for (const c of cards) heights.add(Math.round(c.h * 100));
        }
      }
      expect(heights.size, `${size} ${ink}: card height differs between faces`).toBe(1);
    }
  });
});
