import { describe, expect, it, vi } from 'vitest';
import { PRINT_DESIGNS, PRINT_MOTIFS } from '../../../generated/print-designs.ts';
import { baselineKeepIssues } from '../blocks/baseline-fit.ts';
import type { FaceFit } from '../blocks/fit-face.ts';
import { B, list, note } from '../blocks/fit-fixtures.ts';
import { MAX_KEEP } from '../blocks/limits.ts';
import { REGION_TOL_MM } from '../blocks/regions.ts';
import type { Block, BlockLists } from '../blocks/schema.ts';
import { findings, keepIds, longText, worstCase, worstContent } from '../blocks/worst-case.ts';
import type { Rect } from '../box.ts';
import { facesOf } from '../frames.ts';
import { layoutFaces, layoutScene } from '../layout.ts';
import { inputFor, PARTS } from '../layout-fixtures.ts';
import { SAMPLE_FIELD_KEYS, sampleContent } from '../sample-content.ts';
import type { SceneItem } from '../scene.ts';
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

const DATA_PAGE = PRINT_DESIGNS.find((d) => d.id === 'data-page') as PrintDesign;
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

describe('data-page', () => {
  it('is registered with a frame for every card face', () => {
    expect(DATA_PAGE).toBeDefined();
    expect(new Set(facesOf(DATA_PAGE).map((f) => `${f.size}/${f.face}`))).toEqual(
      new Set(['cr80/front', 'cr80/back', 'cr80/solo', 'cr80p/front', 'cr80p/back', 'cr80p/solo']),
    );
  });

  it('keeps every kept baseline block at every size on the worst-case sample', () => {
    expect(baselineKeepIssues(DATA_PAGE, PARTS)).toEqual([]);
  });

  it.each(SIZES)('%s: the baseline loses no keep block on the worst-case sample', (size) => {
    const lists: BlockLists = {};
    for (const f of facesOf(DATA_PAGE).filter((q) => q.size === size))
      for (const [region, blocks] of Object.entries(f.frame.baseline ?? {}))
        lists[region as keyof BlockLists] = [
          ...(lists[region as keyof BlockLists] ?? []),
          ...(blocks as Block[]),
        ];
    const sample = worstCase(DATA_PAGE, size, lists, PARTS, SAMPLE_FIELD_KEYS);
    expect(
      findings(sample, keepIds(...Object.values(lists))).filter(
        (f) => f.code === 'PAPER_BLOCK_KEEP',
      ),
    ).toEqual([]);
  });

  describe.each(SIZES)('%s: the maximal list on the worst-case content', (size) => {
    it('keeps every kept block on a two-sided card (back region and foot)', () => {
      const sample = worstCase(DATA_PAGE, size, LISTS, PARTS, SAMPLE_FIELD_KEYS, { faces: 'both' });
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
      const sample = worstCase(DATA_PAGE, size, ok, PARTS, SAMPLE_FIELD_KEYS, { faces: 'front' });
      const kept = keepIds(...Object.values(ok));
      expect(kept.size).toBe(MAX_KEEP);
      expect(findings(sample, kept).filter((f) => f.code === 'PAPER_BLOCK_KEEP')).toEqual([]);
      // One over the cap loses its keep flag at save time: the engine demotes it and reports it.
      const over: BlockLists = { ...ok, info: [one('k4', true)] };
      const demoted = worstCase(DATA_PAGE, size, over, PARTS, SAMPLE_FIELD_KEYS, {
        faces: 'front',
      });
      expect(demoted.events.some((e) => e.event === 'demoted' && e.block === 'k4')).toBe(true);
    });

    it.each(['colour', 'mono'] as const)('is clipped nowhere (%s)', (ink) => {
      for (const faces of ['both', 'front'] as const) {
        seen.clear();
        const base = inputFor(DATA_PAGE, size, { blocks: LISTS, ink, faces });
        layoutScene({ ...base, content: worstContent(SAMPLE_FIELD_KEYS) });
        const boxes = new Map<string, Box[][]>();
        for (const f of facesOf(DATA_PAGE).filter((r) => r.size === size))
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

describe('data-page on the product sample', () => {
  /** The product's own sample, with a brand no other role carries, so only the brand slot can match. */
  const input = (
    size: (typeof SIZES)[number],
    faces: 'both' | 'front',
    ink = 'colour' as const,
  ) => {
    const base = inputFor(DATA_PAGE, size, { faces, ink });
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

  it.each(SIZES)('%s: no face prints the org name twice', (size) => {
    for (const faces of ['both', 'front'] as const) {
      const scene = layoutScene(input(size, faces));
      for (const [i, page] of scene.pages.entries()) {
        // A title wrapped over two lines is two text runs: join them.
        const text = [...JSON.stringify(page.items).matchAll(/"text":"([^"]*)"/g)]
          .map((m) => m[1])
          .join(' ');
        const brand = /Zzq Corp/i.test(text.replace(/Zzq Corp: /gi, ''));
        const title = /Harbour Lights: Night Two/i.test(text);
        expect(brand && title, `${size} ${faces} page ${i}: brand and title`).toBe(false);
        // The portrait back gives its height to the QR and carries the logo only.
        if (!(size === 'cr80p' && page.face === 'back'))
          expect(brand || title, `${size} ${faces} page ${i}: no org name`).toBe(true);
      }
    }
  });
});

describe('data-page code ground', () => {
  it('every code slot on every face sits in a well, not on a plate', () => {
    const grounds = facesOf(DATA_PAGE).flatMap((f) =>
      (f.frame.slots ?? []).filter((s) => s.type === 'code').map((s) => s.ground),
    );
    expect(grounds.length).toBeGreaterThan(0);
    expect(grounds.every((g) => g === 'well')).toBe(true);
  });

  it('the ruled field is a motif slot behind the content', () => {
    for (const f of facesOf(DATA_PAGE)) {
      const field = (f.frame.slots ?? []).find(
        (s) => s.id.startsWith('rule-') && s.type === 'motif',
      );
      expect(field, `${f.size}/${f.face}: no field`).toBeDefined();
    }
  });
});

describe('data-page ruling in mono', () => {
  it.each(SIZES)('%s: every face draws a mono-only ruled field and no colour-only one', (size) => {
    for (const faces of ['both', 'front'] as const) {
      const out = layoutFaces({
        ...inputFor(DATA_PAGE, size, { faces, ink: 'mono' }),
        motifs: new Map(PRINT_MOTIFS.map((m) => [m.id, m])),
      });
      expect(out.faces.length).toBeGreaterThan(0);
      for (const f of out.faces) {
        const ids = f.slots.map((s) => s.placed.slot.id);
        expect(
          ids.some((id) => id.startsWith('mono-rule-')),
          `${size} ${f.face}: no mono ruling`,
        ).toBe(true);
        expect(
          ids.some((id) => id === 'rule-tile'),
          `${size} ${f.face}: colour field in mono`,
        ).toBe(false);
      }
    }
  });
});

describe('data-page mono ruling set', () => {
  const EXPECTED: Record<string, string[]> = {
    'cr80/front': ['mono-rule-a'],
    'cr80/back': ['mono-rule-foot', 'mono-rule-right'],
    'cr80/solo': ['mono-rule-foot', 'mono-rule-left'],
    'cr80p/front': ['mono-rule-a'],
    'cr80p/back': ['mono-rule-foot', 'mono-rule-left', 'mono-rule-right'],
    'cr80p/solo': ['mono-rule-foot', 'mono-rule-left', 'mono-rule-right'],
  };
  it.each(SIZES)('%s: each frame draws exactly its mono ruling, each with lines', (size) => {
    const seenKeys = new Set<string>();
    for (const faces of ['both', 'front'] as const) {
      const out = layoutFaces({
        ...inputFor(DATA_PAGE, size, { faces, ink: 'mono' }),
        motifs: new Map(PRINT_MOTIFS.map((m) => [m.id, m])),
      });
      for (const f of out.faces) {
        const key = `${size}/${f.face}`;
        seenKeys.add(key);
        const ruled = f.slots.filter((s) => /rule/.test(s.placed.slot.id));
        expect(ruled.map((s) => s.placed.slot.id).sort(), key).toEqual(EXPECTED[key]);
        for (const s of ruled) {
          const lines = s.drawn.items.flatMap((g) => (g.type === 'group' ? g.items : []));
          expect(
            lines.filter((l) => l.type === 'line').length,
            `${key} ${s.placed.slot.id}`,
          ).toBeGreaterThan(0);
        }
      }
    }
    expect([...seenKeys].sort()).toEqual(
      Object.keys(EXPECTED)
        .filter((k) => k.startsWith(`${size}/`))
        .sort(),
    );
  });
});

describe('data-page ruling clears text in mono', () => {
  /** Text glyph boxes read straight off the scene, with their own proportions (not the engine's padded boxes). */
  const glyphs = (items: SceneItem[], dx = 0, dy = 0, out: Rect[] = []): Rect[] => {
    for (const it of items) {
      if (it.type === 'text')
        out.push({
          x: it.x + dx,
          y: it.baseline + dy - 0.72 * it.size,
          w: it.width,
          h: 0.92 * it.size,
        });
      else if (it.type === 'clip') glyphs(it.items, dx, dy, out);
      else if (it.type === 'group' && !it.repeat) {
        if (it.rotate) throw new Error('a turned group of text: the oracle does not measure it');
        glyphs(it.items, dx + it.x, dy + it.y, out);
      }
    }
    return out;
  };
  const faces = (size: (typeof SIZES)[number], worst: boolean) => {
    const base = inputFor(DATA_PAGE, size, {
      faces: 'both',
      ink: 'mono',
      blocks: worst ? LISTS : {},
    });
    const out = layoutFaces({
      ...base,
      content: worst ? worstContent(SAMPLE_FIELD_KEYS) : sampleContent(),
      motifs: new Map(PRINT_MOTIFS.map((m) => [m.id, m])),
    });
    return out.faces.map((f) => ({
      face: f.face,
      texts: glyphs(f.page.items),
      fields: f.slots
        .filter((s) => s.placed.slot.id.startsWith('mono-rule-'))
        .map((s) => ({
          id: s.placed.slot.id,
          lines: s.drawn.items.flatMap((g) => (g.type === 'group' ? g.items : [])),
        })),
    }));
  };

  it.each(SIZES)('%s: every mono field slot on every face draws at least one line', (size) => {
    for (const f of faces(size, false)) {
      expect(f.fields.length, `${size} ${f.face}: no mono field`).toBeGreaterThan(0);
      for (const field of f.fields)
        expect(
          field.lines.filter((l) => l.type === 'line').length,
          `${size} ${f.face} ${field.id}: draws nothing`,
        ).toBeGreaterThan(0);
    }
  });

  it.each(SIZES)('%s: no ruled segment meets a text glyph, sample or worst case', (size) => {
    for (const worst of [false, true])
      for (const f of faces(size, worst)) {
        expect(f.texts.length).toBeGreaterThan(0);
        for (const field of f.fields)
          for (const l of field.lines) {
            if (l.type !== 'line') continue;
            for (const t of f.texts) {
              const hit =
                Math.max(l.x1, l.x2) > t.x &&
                Math.min(l.x1, l.x2) < t.x + t.w &&
                Math.max(l.y1, l.y2) > t.y &&
                Math.min(l.y1, l.y2) < t.y + t.h;
              expect(hit, `${size} ${f.face} ${field.id} ${worst ? 'worst' : 'sample'}`).toBe(
                false,
              );
            }
          }
      }
  });
});
