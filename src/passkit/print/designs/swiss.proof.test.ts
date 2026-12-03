import { describe, expect, it, vi } from 'vitest';
import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import { baselineKeepIssues } from '../blocks/baseline-fit.ts';
import type { FaceFit } from '../blocks/fit-face.ts';
import { B, list, note } from '../blocks/fit-fixtures.ts';
import { REGION_TOL_MM } from '../blocks/regions.ts';
import type { Block, BlockLists } from '../blocks/schema.ts';
import { findings, keepIds, longText, worstCase } from '../blocks/worst-case.ts';
import { facesOf } from '../frames.ts';
import { layoutScene } from '../layout.ts';
import { inputFor, PARTS } from '../layout-fixtures.ts';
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

const SWISS = PRINT_DESIGNS.find((d) => d.id === 'swiss') as PrintDesign;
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

describe('swiss', () => {
  it('is registered with a frame for every card face', () => {
    expect(SWISS).toBeDefined();
    expect(new Set(facesOf(SWISS).map((f) => `${f.size}/${f.face}`))).toEqual(
      new Set(['cr80/front', 'cr80/back', 'cr80/solo', 'cr80p/front', 'cr80p/back', 'cr80p/solo']),
    );
  });

  it('keeps every kept baseline block at every size on the worst-case sample', () => {
    expect(baselineKeepIssues(SWISS, PARTS)).toEqual([]);
  });

  it.each(SIZES)('%s: the baseline loses no keep block on the worst-case sample', (size) => {
    const lists: BlockLists = {};
    for (const f of facesOf(SWISS).filter((q) => q.size === size))
      for (const [region, blocks] of Object.entries(f.frame.baseline ?? {}))
        lists[region as keyof BlockLists] = [
          ...(lists[region as keyof BlockLists] ?? []),
          ...(blocks as Block[]),
        ];
    const sample = worstCase(SWISS, size, lists, PARTS, ['member', 'plan', 'access']);
    expect(
      findings(sample, keepIds(...Object.values(lists))).filter(
        (f) => f.code === 'PAPER_BLOCK_KEEP',
      ),
    ).toEqual([]);
  });

  describe.each(SIZES)('%s: the maximal list', (size) => {
    it.each(['colour', 'mono'] as const)(
      'is clipped nowhere and drops no keep block (%s)',
      (ink) => {
        for (const faces of ['both', 'front'] as const) {
          seen.clear();
          const scene = layoutScene(inputFor(SWISS, size, { blocks: LISTS, ink, faces }));
          const boxes = new Map<string, Box[][]>();
          for (const f of facesOf(SWISS).filter((r) => r.size === size))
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
          // A solo face has one small region for details, stub and info, so a maximal keep list cannot fit by design: its keep proof is the baseline's above.
          const kept = faces === 'front' ? new Set<string>() : keepIds(...Object.values(LISTS));
          const lost = (scene.fit ?? []).filter(
            (e) => kept.has(e.block) && (e.event === 'dropped' || e.event === 'overflow'),
          );
          expect(lost).toEqual([]);
        }
      },
    );
  });
});

describe('swiss on the sample', () => {
  const sampleInput = (size: (typeof SIZES)[number], faces: 'both' | 'front') => {
    const base = inputFor(SWISS, size, { faces });
    return {
      ...base,
      content: {
        ...base.content,
        roles: {
          ...base.content.roles,
          brand: 'Harbour Lights',
          holder: 'Alex Morgan',
          type: 'Crew',
        },
        extras: [
          { label: 'Member ID', text: 'HL-48213' },
          { label: 'Plan', text: 'Annual' },
          { label: 'Access', text: 'All doors' },
        ],
      },
    };
  };

  it.each(SIZES)(
    '%s: draws every baseline block with content, the org name, and no role twice',
    (size) => {
      for (const faces of ['both', 'front'] as const) {
        seen.clear();
        const scene = layoutScene(sampleInput(size, faces));
        // The portrait solo face has no room beside the logo for the name; every other face shows it.
        if (size === 'cr80' || faces === 'both')
          expect(JSON.stringify(scene.pages)).toMatch(/harbour lights/i);
        const drawn = new Set<string>();
        for (const fit of seen) {
          const ids = fit.puts.map((p) => p.put.block.id);
          expect(new Set(ids).size, `${size} ${faces}: a block drawn twice`).toBe(ids.length);
          expect(ids.filter((id) => id === 'role').length).toBeLessThanOrEqual(1);
          expect(fit.events.filter((e) => e.event === 'dropped' || e.event === 'overflow')).toEqual(
            [],
          );
          for (const id of ids) drawn.add(id);
        }
        const expected = faces === 'both' ? ['role', 'facts', 'terms'] : ['role', 'terms'];
        for (const id of expected)
          expect(drawn.has(id), `${size} ${faces}: ${id} not drawn`).toBe(true);
      }
    },
  );
});
