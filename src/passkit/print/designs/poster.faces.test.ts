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
import { clearances, drawn, emptyCells, flat } from './poster.scene-checks.ts';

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

const POSTER = PRINT_DESIGNS.find((d) => d.id === 'poster') as PrintDesign;
const DOT_MM = 25.4 / 300;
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
/** The type floor per stock: 6 pt on a card, 7 pt on paper. */
const FLOOR = { card: 5.95, half: 6.95, strip: 6.95, page: 6.95 } as const;
/** What every Paper face must draw on the sample: the holder, the seat fact, the pass code and the terms. */
const PAPER_TEXT = ['Alex Morgan', 'Mar 14, 2026', 'H6K3', 'Valid for one entry'];
/** The seat table is on every Paper face but the two narrow strips. */
const SEAT_TABLE = (size: string) => size !== 'atb' && size !== 'stub';
/** Paper QR symbol, mm (25 modules): the owner minimum is 30. */
const SYMBOL_MM = (module: number) => 25 * module;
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

describe('poster faces: every size and face, sample and worst case', () => {
  it('covers every size the design has', () => {
    expect(new Set(facesOf(POSTER).map((f) => f.size))).toEqual(new Set(sizes));
  });

  it.each(sizes)('%s: content, rules, sizes and code on the sample', (size) => {
    for (const faces of ['both', 'front'] as const)
      for (const ink of ['colour', 'mono'] as const) {
        seen.clear();
        const scene = layoutScene({
          ...inputFor(POSTER, size as never, { faces, ink }),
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
          if (STOCK[size] !== 'card')
            for (const need of (SEAT_TABLE(size) ? [...PAPER_TEXT, 'Seat 12'] : PAPER_TEXT).filter(
              (n) => size !== 'stub' || n !== 'Alex Morgan',
            ))
              expect(everything, `${where}: ${need}`).toContain(need);
          const struck = clearances(all).filter((c) => c.gap < 0);
          expect(struck, `${where}: rule through text`).toEqual([]);
          expect(emptyCells(all), `${where}: empty ruled cell`).toEqual([]);
          const heroLines = text.filter((t) =>
            /^(Harbour( Lights:?)?|Lights:|Night Two)$/.test(drawn(t)),
          );
          const holder = text.find((t) => /Alex Morgan/.test(drawn(t)));
          if (heroLines.length) {
            const top = Math.max(...heroLines.map((t) => t.size));
            for (const t of text.filter((q) => !heroLines.includes(q)))
              expect(top, `${where}: "${drawn(t)}"`).toBeGreaterThan(t.size);
            if (holder)
              for (const t of text.filter((q) => !heroLines.includes(q) && q !== holder))
                expect(holder.size, `${where}: holder vs "${drawn(t)}"`).toBeGreaterThanOrEqual(
                  t.size,
                );
          }
          expect(text.filter((t) => /Zzq Corp/i.test(drawn(t))).length, `${where}: org once`).toBe(
            1,
          );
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
            if (STOCK[size] !== 'card')
              expect(
                SYMBOL_MM(door[0].module),
                `${where}: Paper code symbol mm`,
              ).toBeGreaterThanOrEqual(30);
          }
        }
      }
  });

  it.each(sizes)(
    '%s: title largest, no rule through text, nothing clipped on the worst case',
    (size) => {
      for (const faces of ['both', 'front'] as const) {
        const content = worst();
        const scene = layoutScene({
          ...inputFor(POSTER, size as never, { faces, ink: 'colour' }),
          content,
        });
        const holder = String(content.roles.title).slice(0, 6);
        for (const page of scene.pages) {
          const all = flat(page.items);
          const text = all.filter((t): t is SceneText & (typeof all)[number] => t.type === 'text');
          const where = `${size} ${faces} ${page.face} worst`;
          expect(
            clearances(all).filter((c) => c.gap < 0),
            `${where}: rule through text`,
          ).toEqual([]);
          const hero = text.filter((t) => drawn(t).startsWith(holder));
          if (hero.length && STOCK[size] !== 'card') {
            const top = Math.max(...hero.map((t) => t.size));
            for (const t of text.filter((q) => !hero.includes(q)))
              expect(top, `${where}: title vs "${drawn(t).slice(0, 20)}"`).toBeGreaterThanOrEqual(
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
        "a4/front": 19,
        "a6/front": 15,
        "atb/front": 15,
        "cr80/back": 12,
        "cr80/solo": 10,
        "cr80p/back": 12,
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
