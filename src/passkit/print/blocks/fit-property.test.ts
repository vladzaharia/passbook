import { describe, expect, it, vi } from 'vitest';
import type { PaperSize } from '../../template/paper-sizes.ts';
import { layoutScene } from '../layout.ts';
import { inputFor, REGIONS } from '../layout-fixtures.ts';
import type { Scene } from '../scene.ts';
import type { PrintDesign } from '../schema.ts';
import type { FaceFit } from './fit-face.ts';
import { EMPTY, note, raw, rng, run, textOf, texts, withBoxes } from './fit-fixtures.ts';
import { REGION_TOL_MM } from './regions.ts';
import type { Block } from './schema.ts';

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

interface Box {
  l: number;
  t: number;
  w: number;
  h: number;
}

/** The boxes of every region slot of a design, by slot id: the fixtures give each slot four numbers. */
function boxesOf(design: PrintDesign, format: string): Map<string, Box[]> {
  const out = new Map<string, Box[]>();
  const f = design.formats[format as keyof PrintDesign['formats']];
  for (const face of [f?.front, f?.back])
    for (const s of face?.slots ?? [])
      if (s.type === 'region') out.set(s.id, (s.boxes ?? []) as Box[]);
  return out;
}

const keepIds = (blocks: Record<string, Block[]>) =>
  Object.values(blocks).flatMap((l) => l.filter((b) => b.keep).map((b) => b.id));

/**
 * What fitting promises, over every face drawn: nothing outside its box or over another block,
 * every `keep` block drawn or named in an `overflow` event, and `overflow` for `keep` blocks only.
 */
function assertSafe(
  scene: Scene,
  boxes: Map<string, Box[]>,
  blocks: Record<string, Block[]>,
  label: string,
) {
  const over = new Set((scene.fit ?? []).filter((e) => e.event === 'overflow').map((e) => e.block));
  const keeps = new Set(keepIds(blocks));
  for (const id of over) expect(keeps.has(id), `${label}: ${id} overflowed, not kept`).toBe(true);
  const all = [...seen].flatMap((f) => f.puts);
  for (const { slot, put } of all) {
    const box = boxes.get(slot)?.[put.cell];
    expect(box, `${label}: ${slot} cell ${put.cell}`).toBeDefined();
    if (!box) continue;
    const r = put.rect;
    const at = `${label}: ${put.block.id} in ${slot}`;
    expect(r.x, at).toBeGreaterThanOrEqual(box.l - REGION_TOL_MM);
    expect(r.x + r.w, at).toBeLessThanOrEqual(box.l + box.w + REGION_TOL_MM);
    expect(r.y, at).toBeGreaterThanOrEqual(box.t - REGION_TOL_MM);
    expect(r.y + r.h, at).toBeLessThanOrEqual(box.t + box.h + REGION_TOL_MM);
    for (const t of texts(put.items)) {
      expect(t.baseline, `${at}: "${textOf(t)}"`).toBeGreaterThanOrEqual(r.y - REGION_TOL_MM);
      expect(t.baseline, `${at}: "${textOf(t)}"`).toBeLessThanOrEqual(r.y + r.h + REGION_TOL_MM);
    }
  }
  // Two blocks of one face never share ground.
  for (const face of seen)
    for (const [i, a] of face.puts.entries())
      for (const b of face.puts.slice(i + 1)) {
        const [p, q] = [a.put.rect, b.put.rect];
        const dx = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x);
        const dy = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
        const hit = dx > REGION_TOL_MM && dy > REGION_TOL_MM;
        expect(hit, `${label}: ${a.put.block.id} over ${b.put.block.id}`).toBe(false);
      }
  const placed = new Set(all.map((p) => p.put.block.id));
  // A keep block is drawn, or named in an event: `overflow` (no room) or `dropped` (its kind is not allowed
  // in the region and no later region takes it).
  const named = new Set(
    (scene.fit ?? [])
      .filter((e) => e.event === 'overflow' || e.event === 'dropped')
      .map((e) => e.block),
  );
  for (const id of keeps)
    expect(placed.has(id) || named.has(id), `${label}: ${id} lost`).toBe(true);
}

const draw = (design: PrintDesign, size: PaperSize, blocks: Record<string, Block[]>) => {
  seen.clear();
  return layoutScene(inputFor(design, size, { blocks }));
};

describe('the fitter over random block lists', () => {
  const page = boxesOf(REGIONS, 'page');
  it.each(Array.from({ length: 60 }, (_, i) => i + 1))('seed %i keeps every promise', (seed) => {
    const blocks = raw(seed, false);
    assertSafe(draw(REGIONS, 'letter', blocks), page, blocks, `seed ${seed}`);
    // Blocks of one source list keep their order within a region.
    for (const slot of new Set([...seen].flatMap((f) => f.puts.map((p) => p.slot)))) {
      const bySource = new Map<string, number[]>();
      for (const p of [...seen].flatMap((f) => f.puts).filter((q) => q.slot === slot)) {
        const [region, index] = p.put.block.id.split('-');
        bySource.set(region ?? '', [...(bySource.get(region ?? '') ?? []), Number(index)]);
      }
      for (const order of bySource.values())
        expect(order).toEqual([...order].sort((a, b) => a - b));
    }
  });

  it.each([1, 7, 23, 41, 59])('seed %i: key order and repeat runs give the same scene', (seed) => {
    const a = layoutScene(inputFor(REGIONS, 'letter', { blocks: raw(seed, false) }));
    const b = layoutScene(inputFor(REGIONS, 'letter', { blocks: raw(seed, true) }));
    expect(b).toEqual(a);
    expect(layoutScene(inputFor(REGIONS, 'letter', { blocks: raw(seed, false) }))).toEqual(a);
  });
});

/** Boxes of random small sizes, stacked so no two touch: the room is tiny, the keeps many. */
function tiny(seed: number, format: 'card-portrait' | 'half' | 'page', face: 'front' | 'back') {
  const next = rng(seed * 7919);
  const slots =
    format === 'card-portrait'
      ? ['r-details', 'r-info', 'r-foot']
      : ['r-lead', 'r-details', 'r-info', 'r-foot', 'r-cutout'];
  let t = 8;
  const boxes: Record<string, Box[]> = {};
  for (const id of slots) {
    const h = 2 + next() * 12;
    boxes[id] = [{ l: id === 'r-cutout' ? 150 : 4, t, w: 20 + next() * 30, h }];
    t += h + 1;
  }
  return withBoxes(format, face, boxes);
}

describe('the fitter with tiny boxes and many keep blocks', () => {
  const cases = [
    ['card-portrait', 'back', 'cr80p'],
    ['half', 'front', 'half'],
    ['page', 'front', 'letter'],
  ] as const;
  for (const [format, face, size] of cases)
    it.each(Array.from({ length: 40 }, (_, i) => 100 + i))(`${format} seed %i`, (seed) => {
      const design = tiny(seed, format, face);
      // Only the regions the format has: a block of a region with no slot is `unmapped`, not fitted.
      const blocks = raw(seed, false, true);
      if (format !== 'page') delete blocks.cutout;
      assertSafe(draw(design, size, blocks), boxesOf(design, format), blocks, `${format} ${seed}`);
    });

  it('draws nothing outside its box for the reviewer input: three long keeps in a 5 mm box', () => {
    const design = withBoxes('card-portrait', 'back', {
      'r-details': [{ l: 4, t: 26, w: 46, h: 5 }],
      'r-info': [{ l: 4, t: 32, w: 46, h: 14 }],
    });
    const text = 'K alpha beta gamma delta epsilon '.repeat(12);
    const blocks = {
      ...EMPTY,
      details: ['k1', 'k2', 'k3'].map((id) => note(id, text.replace('K', id), { keep: true })),
      info: [note('i1', 'Info line')],
    };
    const scene = draw(design, 'cr80p', blocks);
    assertSafe(scene, boxesOf(design, 'card-portrait'), blocks, 'reviewer');
    expect(run('cr80p', blocks, design).events).toMatchInlineSnapshot(`
      [
        "r-details:k1:shrunk",
        "r-details:k2:moved>r-info",
        "r-details:k3:moved>r-info",
        "r-details:k1:ellipsized",
        "r-info:k2:shrunk",
        "r-info:k3:shrunk",
        "r-info:i1:moved>r-foot",
        "r-info:k2:ellipsized",
        "r-info:k3:ellipsized",
      ]
    `);
  });
});
