import { env } from 'cloudflare:test';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import type { KitSize } from '../../../shared/contracts/scan-practice.ts';
import { embedFonts } from './pdf-fonts.ts';
import { Pen, PT } from './pdf-kit.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { SPIKE_OUT } from './staff-kit-guide.ts';
import type { KitItem } from './staff-kit-model.ts';
import { layoutPracticePack } from './staff-kit-practice.ts';
import { practiceInput } from './staff-kit-practice-fixtures.ts';
import { CODE_CLEAR, CODES_PER_ROW } from './staff-kit-practice-flow.ts';
import { CARD } from './staff-kit-practice-forms-parts.ts';
import { gridOf, KIT_PAPER_MM } from './staff-kit-tokens.ts';

type Code = Extract<KitItem, { k: 'code' }>;
const IN = 25.4;

async function pages(
  load: 'min' | 'typical' | 'max',
  paper: 'letter' | 'tabloid',
  kitSize: KitSize,
) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const size = KIT_PAPER_MM[paper];
  const pen = new Pen(
    doc.addPage([size.w * PT, size.h * PT]),
    await embedFonts(doc, env.ASSETS, true),
    false,
    { lossy: false },
    size.h,
  );
  const input = practiceInput(load, paper);
  const door = { ...input.door, meta: { ...input.door.meta, size: kitSize } };
  return layoutPracticePack(pen, paper, { ...input, door }).pages;
}

/** The symbol inside a code's box: the quiet zone around it is clear paper. */
const symbol = (c: Code): Code['box'] => {
  const s = (c.box.w * c.drawing.symbol) / c.drawing.whole;
  const m = (c.box.w - s) / 2;
  return { x: c.box.x + m, y: c.box.y + m, w: s, h: s };
};

const gap = (a: Code['box'], b: Code['box']) =>
  Math.hypot(
    Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w)),
    Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h)),
  );

type Rect = Extract<KitItem, { k: 'rect' }>;
/** Actual-size cards: a real card's face, Letter's code on every paper. */
const cards = (items: KitItem[]) =>
  items.filter(
    (i): i is Rect =>
      i.k === 'rect' && Math.abs(i.box.w - CARD.w) < 0.01 && Math.abs(i.box.h - CARD.h) < 0.01,
  );
const inside = (b: Code['box'], r: Rect['box'], pad = 0) =>
  b.x - pad >= r.x - 0.01 &&
  b.y - pad >= r.y - 0.01 &&
  b.x + b.w + pad <= r.x + r.w + 0.01 &&
  b.y + b.h + pad <= r.y + r.h + 0.01;
const centred = (b: Code['box'], r: Rect['box']) =>
  inside({ x: b.x + b.w / 2, y: b.y + b.h / 2, w: 0, h: 0 }, r);

/** Codes whose boxes share a band across the page. */
const sameRow = (a: Code['box'], b: Code['box']) => a.y < b.y + b.h && b.y < a.y + a.h;

const CASES = [
  ['typical', 'letter', 'standard', IN],
  ['max', 'letter', 'standard', IN],
  ['min', 'letter', 'standard', IN],
  ['typical', 'letter', 'large', 1.2 * IN],
  ['typical', 'tabloid', 'standard', 1.5 * IN],
] as const;

describe('printed practice codes', () => {
  for (const [load, paper, kitSize, min] of CASES)
    it(`are ${min / IN} in, 1.5 in apart, ${CODES_PER_ROW} to a row: ${load} ${paper} ${kitSize}`, async () => {
      for (const p of await pages(load, paper, kitSize)) {
        const codes = p.items.filter((i): i is Code => i.k === 'code');
        const onCard = (c: Code) => cards(p.items).some((r) => centred(c.box, r.box));
        for (const c of codes) {
          const sym = (c.box.w * c.drawing.symbol) / c.drawing.whole;
          expect(sym).toBeGreaterThanOrEqual((onCard(c) ? IN : min) - 0.01);
          expect(codes.filter((o) => sameRow(o.box, c.box)).length).toBeLessThanOrEqual(
            CODES_PER_ROW,
          );
        }
        for (const [i, a] of codes.entries())
          for (const b of codes.slice(i + 1))
            expect(gap(symbol(a), symbol(b))).toBeGreaterThanOrEqual(CODE_CLEAR - 0.01);
      }
    });
});

describe('printed practice pages', () => {
  for (const [load, paper, kitSize] of CASES)
    it(`print actual-size cards whole: ${load} ${paper} ${kitSize}`, async () => {
      for (const p of await pages(load, paper, kitSize))
        for (const r of cards(p.items)) {
          const words = p.items.filter(
            (t): t is Extract<KitItem, { k: 'text' }> =>
              t.k === 'text' && centred({ x: t.x, y: t.y, w: 0, h: 0 }, r.box),
          );
          expect(words.filter((t) => t.text.includes('…')).map((t) => t.text)).toEqual([]);
          for (const c of p.items.filter((i): i is Code => i.k === 'code'))
            if (centred(c.box, r.box)) expect(inside(c.box, r.box, SPIKE_OUT)).toBe(true);
        }
    });

  for (const [load, paper, kitSize] of CASES)
    it(`keep text above the footer: ${load} ${paper} ${kitSize}`, async () => {
      const bottom = contentBottom(gridOf(paper));
      const over = (await pages(load, paper, kitSize)).flatMap((p, n) => {
        // The footer starts at its rule, the last full-width line under the content.
        const rule = Math.max(
          ...p.items.map((i) => (i.k === 'line' && i.y1 === i.y2 && i.y1 > bottom ? i.y1 : 0)),
        );
        return p.items
          .filter((t) => t.k === 'text' && t.y < rule && t.y + t.st.size * 0.3528 > bottom + 0.2)
          .map((t) => `p${n + 1} ${t.k === 'text' ? t.text : ''}`);
      });
      expect(over).toEqual([]);
    });
});
