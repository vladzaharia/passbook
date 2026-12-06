import { env } from 'cloudflare:test';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { embedFonts } from './pdf-fonts.ts';
import { Pen, PT } from './pdf-kit.ts';
import type { KitItem } from './staff-kit-model.ts';
import { layoutPracticePack } from './staff-kit-practice.ts';
import { practiceInput } from './staff-kit-practice-fixtures.ts';
import { KIT_PAPER_MM } from './staff-kit-tokens.ts';

type Code = Extract<KitItem, { k: 'code' }>;
const IN = 25.4;

async function pages(load: 'min' | 'typical' | 'max', paper: 'letter' | 'tabloid') {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const size = KIT_PAPER_MM[paper];
  const pen = new Pen(
    doc.addPage([size.w * PT, size.h * PT]),
    await embedFonts(doc, env.ASSETS, true),
    false,
    { lossy: false },
    size.h,
  );
  return layoutPracticePack(pen, paper, practiceInput(load, paper)).pages;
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

describe('printed practice codes', () => {
  for (const [load, paper, min] of [
    ['typical', 'letter', IN],
    ['max', 'letter', IN],
    ['min', 'letter', IN],
    ['typical', 'tabloid', 1.5 * IN],
  ] as const)
    it(`are 1.0 in and 0.75 in apart: ${load} ${paper}`, async () => {
      for (const p of await pages(load, paper)) {
        const codes = p.items.filter((i): i is Code => i.k === 'code');
        for (const c of codes) {
          const sym = (c.box.w * c.drawing.symbol) / c.drawing.whole;
          expect(sym).toBeGreaterThanOrEqual(min - 0.01);
        }
        for (const [i, a] of codes.entries())
          for (const b of codes.slice(i + 1))
            expect(gap(symbol(a), symbol(b))).toBeGreaterThanOrEqual(0.75 * IN - 0.01);
      }
    });
});
