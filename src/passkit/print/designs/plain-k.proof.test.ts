import { describe, expect, it, vi } from 'vitest';
import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import { baselineKeepIssues } from '../blocks/baseline-fit.ts';
import type { FaceFit } from '../blocks/fit-face.ts';
import { B } from '../blocks/fit-fixtures.ts';
import { MAX_KEEP } from '../blocks/limits.ts';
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

const PK = PRINT_DESIGNS.find((d) => d.id === 'plain-k') as PrintDesign;
const SIZES = ['cr80', 'cr80p'] as const;
const one = (id: string, keep: boolean): Block =>
  B({ id, kind: 'heading', text: 'Door 3', ...(keep ? { keep } : {}) });

describe('plain-k', () => {
  it('is registered with a solo frame at both card sizes', () => {
    expect(new Set(facesOf(PK).map((f) => `${f.size}/${f.face}`))).toEqual(
      new Set(['cr80/solo', 'cr80p/solo']),
    );
  });

  it('keeps every kept baseline block at every size on the worst-case sample', () => {
    expect(baselineKeepIssues(PK, PARTS)).toEqual([]);
  });

  it('is ink only: no accent fill anywhere', () => {
    for (const f of facesOf(PK))
      for (const s of f.frame.slots ?? [])
        if (s.type === 'fill') expect(s.role === 'accent').toBe(false);
  });

  describe.each(SIZES)('%s: worst-case content', (size) => {
    it('never drops a kept block up to the keep cap', () => {
      const lists: BlockLists = {
        lead: [one('k1', true)],
        details: [one('k2', true)],
        foot: [B({ id: 'k3', kind: 'terms', text: longText(500), keep: true })],
      };
      const sample = worstCase(PK, size, lists, PARTS, SAMPLE_FIELD_KEYS, { faces: 'front' });
      const kept = keepIds(...Object.values(lists));
      expect(kept.size).toBe(MAX_KEEP);
      expect(findings(sample, kept).filter((f) => f.code === 'PAPER_BLOCK_KEEP')).toEqual([]);
      const over: BlockLists = { ...lists, info: [one('k4', true)] };
      const demoted = worstCase(PK, size, over, PARTS, SAMPLE_FIELD_KEYS, { faces: 'front' });
      expect(demoted.events.some((e) => e.event === 'demoted' && e.block === 'k4')).toBe(true);
    });

    it.each(['colour', 'mono'] as const)('lays out without error (%s)', (ink) => {
      seen.clear();
      const base = inputFor(PK, size, { ink, faces: 'front' });
      layoutScene({ ...base, content: worstContent(SAMPLE_FIELD_KEYS) });
      expect(seen.size).toBeGreaterThan(0);
    });
  });

  describe.each(SIZES)('%s: product sample', (size) => {
    const input = (ink: 'colour' | 'mono' = 'colour') => {
      const base = inputFor(PK, size, { faces: 'front', ink });
      const content = sampleContent();
      return { ...base, content: { ...content, roles: { ...content.roles, brand: 'Zzq Corp' } } };
    };

    it.each(['colour', 'mono'] as const)(
      'draws the whole baseline, nothing dropped (%s)',
      (ink) => {
        seen.clear();
        const scene = layoutScene(input(ink));
        const drawn = new Set<string>();
        for (const fit of seen) {
          const ids = fit.puts.map((p) => p.put.block.id);
          expect(new Set(ids).size, 'a block drawn twice').toBe(ids.length);
          expect(fit.events.filter((e) => e.event === 'dropped' || e.event === 'overflow')).toEqual(
            [],
          );
          for (const id of ids) drawn.add(id);
        }
        expect((scene.fit ?? []).filter((e) => e.event === 'dropped')).toEqual([]);
        for (const id of ['valid', 'venue', 'contact', 'terms'])
          expect(drawn.has(id), `${id} not drawn`).toBe(true);
      },
    );

    it('prints the org name once and the brand slot carries it', () => {
      const scene = layoutScene(input());
      const text = JSON.stringify(scene.pages.flatMap((p) => p.items));
      const brand = /Zzq Corp/i.test(text.replace(/Zzq Corp: /gi, ''));
      const title = /Harbour Lights: Night Two/i.test(text);
      expect(brand && title).toBe(false);
      expect(brand || title).toBe(true);
    });
  });
});
