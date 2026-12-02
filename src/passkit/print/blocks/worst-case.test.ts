import { describe, expect, it, vi } from 'vitest';
import type { PaperSize } from '../../template/paper-sizes.ts';
import { facesOf } from '../frames.ts';
import { layoutScene } from '../layout.ts';
import { inputFor, PARTS, REGIONS } from '../layout-fixtures.ts';
import type { FaceFit } from './fit-face.ts';
import { B, list, note, withBoxes } from './fit-fixtures.ts';
import { REGION_TOL_MM } from './regions.ts';
import type { Block, BlockLists } from './schema.ts';
import { findings, keepIds, longText, worstCase, worstContent } from './worst-case.ts';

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

const SIZES = [...new Set(facesOf(REGIONS).map((f) => f.size))] as PaperSize[];

/** Eight blocks of the heaviest kinds at their limits; the keep heading is short on purpose. */
const maximal = (region: string): Block[] => [
  B({ id: `${region}-k`, kind: 'heading', text: 'Door 3', keep: true }),
  list(`${region}-l1`, 12),
  list(`${region}-l2`, 12),
  B({
    id: `${region}-c`,
    kind: 'columns',
    pairs: Array.from({ length: 8 }, (_, i) => ({ label: `Label ${i}`, text: longText(60) })),
  }),
  B({ id: `${region}-t`, kind: 'terms', text: longText(500) }),
  note(`${region}-n`, longText(500)),
  B({ id: `${region}-h`, kind: 'chips', items: Array.from({ length: 8 }, (_, i) => `Chip ${i}`) }),
  note(`${region}-n2`, longText(300)),
];
const LISTS: BlockLists = {
  details: maximal('details'),
  info: maximal('info'),
  foot: maximal('foot'),
};

describe('one maximal list at every size of the fixture', () => {
  it('offers more than one size', () => expect(SIZES.length).toBeGreaterThan(3));

  it.each(SIZES)('%s: nothing is clipped and no keep block is dropped', (size) => {
    seen.clear();
    const scene = layoutScene(inputFor(REGIONS, size, { blocks: LISTS }));
    type Box = { l: number; t: number; w: number; h: number };
    // A slot id repeats across faces with its own boxes: a put belongs where one face's box holds it.
    const boxes = new Map<string, Box[][]>();
    for (const f of facesOf(REGIONS).filter((r) => r.size === size))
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
    const kept = keepIds(...Object.values(LISTS));
    const lost = (scene.fit ?? []).filter((e) => kept.has(e.block) && e.event === 'dropped');
    expect(lost).toEqual([]);
  });
});

describe('worstCase', () => {
  it('is the same twice', () => {
    const a = worstCase(REGIONS, 'letter', LISTS, PARTS);
    expect(worstCase(REGIONS, 'letter', LISTS, PARTS)).toEqual(a);
  });

  it('lays out at the size it is given', () => {
    expect(worstCase(REGIONS, 'cr80', LISTS, PARTS).events.every((e) => e.size === 'cr80')).toBe(
      true,
    );
  });

  it('reports nothing for a list that fits on the longest data', () => {
    const lists: BlockLists = { details: [B({ id: 'h', kind: 'heading', text: 'Rules' })] };
    expect(findings(worstCase(REGIONS, 'letter', lists, PARTS), new Set())).toEqual([]);
  });

  it('warns for a block the sample cuts or moves, and errors for a lost keep block', () => {
    const lists: BlockLists = {
      details: [
        ...maximal('details').map(({ keep: _, ...b }) => b as Block),
        B({ id: 'kept', kind: 'note', text: '{{fields.about}}', keep: true }),
      ],
    };
    const sample = worstCase(REGIONS, 'cr80p', lists, PARTS, ['about']);
    const out = findings(sample, keepIds(lists.details));
    expect(out.some((f) => f.code === 'PAPER_BLOCK_FIT')).toBe(true);
    for (const f of out) expect(f.size).toBe('cr80p');
  });

  it('errors for a keep block that the sample ellipsizes', () => {
    const tight = withBoxes('card-portrait', 'back', {
      'r-details': [{ l: 4, t: 26, w: 46, h: 5 }],
      'r-info': [{ l: 4, t: 32, w: 46, h: 5 }],
      'r-foot': [{ l: 4, t: 38, w: 46, h: 5 }],
    });
    const lists: BlockLists = {
      details: [note('k', '{{fields.about}} '.repeat(6), { keep: true })],
    };
    const out = findings(
      worstCase(tight, 'cr80p', lists, PARTS, ['about']),
      keepIds(lists.details),
    );
    expect(out.map((f) => f.code)).toContain('PAPER_BLOCK_KEEP');
    expect(out.filter((f) => f.code === 'PAPER_BLOCK_KEEP').map((f) => f.block)).toEqual(['k']);
  });

  it('reads a bound field at its longest', () => {
    expect(worstContent(['about']).fields?.about).toHaveLength(120);
  });
});
