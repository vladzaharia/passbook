import { describe, expect, it, vi } from 'vitest';
import { layoutScene } from '../layout.ts';
import { inputFor, REGIONS } from '../layout-fixtures.ts';
import type { FaceFit } from './fit-face.ts';
import { B } from './fit-fixtures.ts';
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

/** mulberry32: a seeded generator, so the same seed is the same blocks everywhere. */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const REGIONS_DRAWN = ['lead', 'details', 'info', 'foot', 'cutout'] as const;

/** Raw blocks, as an API client would send them. `flip` writes each object's keys the other way round. */
function raw(seed: number, flip: boolean): Record<string, Block[]> {
  const next = rng(seed);
  const pick = (n: number) => Math.floor(next() * n);
  let keeps = 0;
  const out: Record<string, Block[]> = {};
  for (const region of REGIONS_DRAWN) {
    const blocks: Block[] = [];
    for (let i = 0; i < 1 + pick(8); i++) {
      const id = `${region}-${i}`;
      const kind = ['heading', 'note', 'list', 'terms', 'spacer', 'divider'][pick(6)] as string;
      const o: Record<string, unknown> = { id, kind };
      if (kind === 'heading') o.text = `Head ${'w'.repeat(1 + pick(12))}`;
      if (kind === 'note') o.text = 'alpha beta gamma '.repeat(1 + pick(10));
      if (kind === 'list')
        o.lines = Array.from({ length: 1 + pick(12) }, (_, k) => `Row ${k} ${id}`);
      if (kind === 'terms') o.text = 'Terms apply. '.repeat(1 + pick(14));
      if (
        ['heading', 'note', 'list'].includes(kind) &&
        region !== 'lead' &&
        region !== 'cutout' &&
        keeps < 3 &&
        next() < 0.2
      ) {
        o.keep = true;
        keeps++;
      }
      const e = Object.entries(o);
      blocks.push(B(Object.fromEntries(flip ? e.reverse() : e)));
    }
    out[region] = blocks;
  }
  if (!flip) return out;
  return Object.fromEntries(Object.entries(out).reverse());
}

const page = REGIONS.formats.page?.front;
const boxes = (slot: string) => {
  const s = page?.slots?.find((q) => q.id === slot);
  return s?.type === 'region' ? s.boxes : [];
};

describe('the fitter over random block lists', () => {
  it.each(Array.from({ length: 60 }, (_, i) => i + 1))('seed %i keeps every promise', (seed) => {
    seen.clear();
    const blocks = raw(seed, false);
    const scene = layoutScene(inputFor(REGIONS, 'letter', { blocks }));
    const fit = [...seen][0];
    expect(fit).toBeDefined();
    const over = new Set(
      (scene.fit ?? []).filter((e) => e.event === 'overflow').map((e) => e.block),
    );
    const puts = fit?.puts ?? [];
    for (const { slot, put } of puts) {
      if (over.has(put.block.id)) continue;
      // The fixture's boxes are all four numbers.
      const box = boxes(slot)[put.cell] as
        | { l: number; t: number; w: number; h: number }
        | undefined;
      expect(box, `${slot} cell ${put.cell}`).toBeDefined();
      if (!box) continue;
      const w = put.rect.w;
      expect(put.rect.x).toBeGreaterThanOrEqual(box.l - REGION_TOL_MM);
      expect(put.rect.x + w).toBeLessThanOrEqual(box.l + box.w + REGION_TOL_MM);
      expect(put.rect.y).toBeGreaterThanOrEqual(box.t - REGION_TOL_MM);
      expect(put.rect.y + put.rect.h).toBeLessThanOrEqual(box.t + box.h + REGION_TOL_MM);
    }
    for (const slot of new Set(puts.map((p) => p.slot))) {
      const mine = puts.filter((p) => p.slot === slot).map((p) => p.put);
      for (let i = 1; i < mine.length; i++) {
        const a = mine[i - 1];
        const b = mine[i];
        if (!a || !b) continue;
        if (a.cell === b.cell)
          expect(b.rect.y).toBeGreaterThanOrEqual(a.rect.y + a.rect.h - REGION_TOL_MM);
        else expect(b.cell).toBeGreaterThan(a.cell);
      }
    }
    // Every keep block is on the page; blocks of one source list keep their order within a region.
    const placed = puts.map((p) => p.put.block);
    for (const list of Object.values(blocks))
      for (const b of list) if (b.keep) expect(placed.some((q) => q.id === b.id)).toBe(true);
    for (const slot of new Set(puts.map((p) => p.slot))) {
      const bySource = new Map<string, number[]>();
      for (const p of puts.filter((q) => q.slot === slot)) {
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
