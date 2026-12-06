import { env } from 'cloudflare:test';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import type { KitSize } from '../../../shared/contracts/scan-practice.ts';
import { embedFonts } from './pdf-fonts.ts';
import { Pen, PT } from './pdf-kit.ts';
import type { KitItem } from './staff-kit-model.ts';
import { layoutPracticePack } from './staff-kit-practice.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { practiceInput } from './staff-kit-practice-fixtures.ts';
import { CODE_CLEAR, CODES_PER_ROW } from './staff-kit-practice-flow.ts';
import { KIT_PAPER_MM } from './staff-kit-tokens.ts';

type Code = Extract<KitItem, { k: 'code' }>;
const IN = 25.4;
const MEET = MEET_COPY.part.meet;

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

/** Codes whose boxes share a band across the page. */
const sameRow = (a: Code['box'], b: Code['box']) => a.y < b.y + b.h && b.y < a.y + a.h;

describe('printed practice codes', () => {
  for (const [load, paper, kitSize, min] of [
    ['typical', 'letter', 'standard', IN],
    ['max', 'letter', 'standard', IN],
    ['min', 'letter', 'standard', IN],
    ['typical', 'letter', 'large', 1.2 * IN],
    ['typical', 'tabloid', 'standard', 1.5 * IN],
  ] as const)
    it(`are ${min / IN} in, 1.5 in apart, ${CODES_PER_ROW} to a row: ${load} ${paper} ${kitSize}`, async () => {
      for (const p of await pages(load, paper, kitSize)) {
        const codes = p.items.filter((i): i is Code => i.k === 'code');
        // The Meet the door form pages show a pass's own forms side by side; only rehearsed codes need 1.5 in.
        const clear = p.items.some((t) => t.k === 'text' && t.text === MEET)
          ? 0.75 * IN
          : CODE_CLEAR;
        for (const c of codes) {
          const sym = (c.box.w * c.drawing.symbol) / c.drawing.whole;
          expect(sym).toBeGreaterThanOrEqual(min - 0.01);
          expect(codes.filter((o) => sameRow(o.box, c.box)).length).toBeLessThanOrEqual(
            CODES_PER_ROW,
          );
        }
        for (const [i, a] of codes.entries())
          for (const b of codes.slice(i + 1))
            expect(gap(symbol(a), symbol(b))).toBeGreaterThanOrEqual(clear - 0.01);
      }
    });
});
