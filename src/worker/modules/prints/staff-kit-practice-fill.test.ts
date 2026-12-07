import { env } from 'cloudflare:test';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { embedFonts } from './pdf-fonts.ts';
import { Pen } from './pdf-kit.ts';
import { HEAD_NAME_MIN } from './staff-kit-guide.ts';
import { layoutPracticePack } from './staff-kit-practice.ts';
import { lightPages } from './staff-kit-practice-fill.ts';
import { MAX_ORG, practiceInput } from './staff-kit-practice-fixtures.ts';
import { KIT_PAPER_MM } from './staff-kit-tokens.ts';

async function penFor() {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const fonts = await embedFonts(doc, env.ASSETS, true);
  const dim = KIT_PAPER_MM.letter;
  const page = doc.addPage([dim.w * 2.8346, dim.h * 2.8346]);
  return new Pen(page, fonts, false, { lossy: false }, dim.h);
}

describe('practice pack page fill', () => {
  for (const load of ['min', 'typical', 'max'] as const)
    it(`has no near-empty continuation page at ${load}`, async () => {
      const pen = await penFor();
      const f = layoutPracticePack(pen, 'letter', practiceInput(load, 'letter'));
      expect(lightPages(f, pen)).toEqual([]);
    });
});

describe('page head org name', () => {
  it('shrinks, then ends at a whole word with an ellipsis', async () => {
    const pen = await penFor();
    const f = layoutPracticePack(pen, 'letter', practiceInput('max', 'letter'));
    const head = f.pages[1]?.items.find(
      (i) => i.k === 'text' && MAX_ORG.startsWith(i.text.replace(/…$/, '')) && i.text.length > 8,
    );
    if (head?.k !== 'text') throw new Error('no org name in the head');
    expect(head.st.size).toBeGreaterThanOrEqual(HEAD_NAME_MIN - 1e-6);
    expect(head.text).toMatch(/…$/);
    const kept = head.text.slice(0, -1);
    expect(MAX_ORG.startsWith(`${kept} `)).toBe(true);
    expect(pen.measure(head.text, head.st)).toBeLessThanOrEqual(f.g.w / 2);
  });
});
