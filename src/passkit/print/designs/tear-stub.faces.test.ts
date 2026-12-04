import { describe, expect, it, vi } from 'vitest';
import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import type { FaceFit } from '../blocks/fit-face.ts';
import { worstContent } from '../blocks/worst-case.ts';
import { facesOf } from '../frames.ts';
import { layoutScene } from '../layout.ts';
import { inputFor } from '../layout-fixtures.ts';
import { PT } from '../layout-types.ts';
import { SAMPLE_FIELD_KEYS, sampleContent } from '../sample-content.ts';
import type { SceneText } from '../scene.ts';
import type { PrintDesign } from '../schema.ts';
import { clearances, drawn, emptyCells, flat, lowestShare } from './tear-stub.scene-checks.ts';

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

const DESIGN = PRINT_DESIGNS.find((d) => d.id === 'tear-stub') as PrintDesign;
const DOT_MM = 25.4 / 300;
const STOCK = {
  half: 'half',
  'half-letter': 'half',
  atb: 'strip',
  a6: 'strip',
  dl: 'strip',
  postcard: 'strip',
  stub: 'strip',
  'third-letter': 'strip',
} as const;
/** The type floor per stock: 7 pt on paper. */
const FLOOR = { half: 6.95, strip: 6.95, page: 6.95 } as const;
/** What every Paper face must draw on the sample: the holder, the seat fact, the pass code and the terms. */
const PAPER_TEXT = ['Alex Morgan', 'Seat 12', 'H6K3', 'Valid for one entry'];
/** Paper QR symbol, mm (25 modules): the owner minimum is 30. */
const SYMBOL_MM = (module: number) => 25 * module;
const isPaper = (size: string) => size in STOCK;
const sizes = Object.keys(STOCK) as (keyof typeof STOCK)[];
const dots: Record<string, number> = {};
const smallest: Record<string, number> = {};

type Content = ReturnType<typeof sampleContent>;
const sample = (): Content => {
  const c = sampleContent();
  return { ...c, roles: { ...c.roles, brand: 'Zzq Corp' } };
};
const worst = (): Content =>
  ({ ...worstContent(SAMPLE_FIELD_KEYS), brand: 'Zzq Corp' }) as unknown as Content;

describe('tear-stub faces: every size and face, sample and worst case', () => {
  it('covers every size the design has', () => {
    expect(new Set(facesOf(DESIGN).map((f) => f.size))).toEqual(new Set(sizes));
  });

  it.each(sizes)('%s: content, rules, sizes and code on the sample', (size) => {
    for (const faces of ['both', 'front'] as const)
      for (const ink of ['colour', 'mono'] as const) {
        seen.clear();
        const scene = layoutScene({
          ...inputFor(DESIGN, size as never, { faces, ink }),
          content: sample(),
        });
        for (const fit of seen)
          expect(
            fit.events.filter((e) => e.event === 'dropped' || e.event === 'overflow'),
            `${size} ${faces} ${ink}: dropped`,
          ).toEqual([]);
        for (const page of scene.pages) {
          const all = flat(page.items);
          const text = all.filter((t): t is SceneText & (typeof all)[number] => t.type === 'text');
          const where = `${size} ${faces} ${ink} ${page.face}`;
          const everything = text.map(drawn).join('|');
          for (const t of text) expect(drawn(t), where).not.toMatch(/\+\d+ more|…|\.\.\./i);
          if (isPaper(size))
            for (const need of PAPER_TEXT)
              expect(everything.replaceAll('|', ' '), `${where}: ${need}`).toContain(need);
          const perf = all.filter(
            (c) => c.type === 'line' && (c as unknown as { dash?: number[] }).dash,
          ) as unknown as { x1: number; x2: number; y1: number; y2: number }[];
          expect(perf.length, `${where}: one perforation`).toBe(1);
          expect(perf[0]?.x1, `${where}: perforation is vertical`).toBe(perf[0]?.x2);
          const doorCode = all.find(
            (c) => c.type === 'code' && (c as unknown as { role: string }).role === 'door',
          ) as unknown as { x: number; w?: number } | undefined;
          expect(
            doorCode && doorCode.x < (perf[0]?.x1 ?? 0),
            `${where}: code stays on the body`,
          ).toBe(true);
          const struck = clearances(all).filter((c) => c.gap < 0);
          expect(struck, `${where}: rule through text`).toEqual([]);
          expect(emptyCells(all), `${where}: empty ruled cell`).toEqual([]);
          const heroes = text.filter((t) => /^(Alex|Morgan|Alex Morgan)$/.test(drawn(t)));
          for (const t of text.filter((q) => !heroes.includes(q)))
            for (const h of heroes)
              expect(h.size, `${where}: "${drawn(t)}"`).toBeGreaterThan(t.size);
          expect(text.filter((t) => /Zzq Corp/i.test(drawn(t))).length, `${where}: org once`).toBe(
            1,
          );
          expect(lowestShare(all), `${where}: dead lower band`).toBeGreaterThanOrEqual(0.8);
          const min = Math.min(...text.map((t) => t.size)) / PT;
          expect(min, where).toBeGreaterThanOrEqual(FLOOR[STOCK[size]]);
          const key = `${size}/${page.face}`;
          smallest[key] = Math.min(smallest[key] ?? 99, Math.round(min * 100) / 100);
          const door = all.filter(
            (c) => c.type === 'code' && (c as unknown as { role: string }).role === 'door',
          ) as unknown as { module: number }[];
          expect(door.length <= 1, `${where}: one door code`).toBe(true);
          if (door[0] && ink === 'colour') {
            dots[key] = Math.round(door[0].module / DOT_MM);
            if (isPaper(size))
              expect(
                SYMBOL_MM(door[0].module),
                `${where}: Paper code symbol mm`,
              ).toBeGreaterThanOrEqual(30);
          }
        }
      }
  });

  it.each(sizes)(
    '%s: holder largest, no rule through text, nothing clipped on the worst case',
    (size) => {
      for (const faces of ['both', 'front'] as const) {
        const content = worst();
        const scene = layoutScene({
          ...inputFor(DESIGN, size as never, { faces, ink: 'colour' }),
          content,
        });
        const holder = String(content.roles.holder).slice(0, 6);
        for (const page of scene.pages) {
          const all = flat(page.items);
          const text = all.filter((t): t is SceneText & (typeof all)[number] => t.type === 'text');
          const where = `${size} ${faces} ${page.face} worst`;
          expect(
            clearances(all).filter((c) => c.gap < 0),
            `${where}: rule through text`,
          ).toEqual([]);
          const hero = text.filter((t) => drawn(t).startsWith(holder));
          if (hero.length && isPaper(size)) {
            expect(
              hero.length >= 2 || hero.map(drawn).join('').length >= 14,
              `${where}: holder keeps 14 characters or two lines`,
            ).toBe(true);
            const top = Math.max(...hero.map((t) => t.size));
            for (const t of text.filter((q) => !hero.includes(q)))
              expect(top, `${where}: holder vs "${drawn(t).slice(0, 20)}"`).toBeGreaterThanOrEqual(
                t.size,
              );
          }
        }
      }
    },
  );

  it('QR dots per face and the smallest text per face', () => {
    expect(dots).toMatchInlineSnapshot(`
      {
        "a6/front": 15,
        "atb/front": 15,
        "dl/front": 15,
        "half-letter/front": 15,
        "half/front": 15,
        "postcard/front": 15,
        "stub/front": 15,
        "third-letter/front": 15,
      }
    `);
    expect(smallest).toMatchInlineSnapshot(`
      {
        "a6/front": 7,
        "atb/front": 7,
        "dl/front": 7,
        "half-letter/front": 7,
        "half/front": 7,
        "postcard/front": 7,
        "stub/front": 7,
        "third-letter/front": 7,
      }
    `);
  });
});
