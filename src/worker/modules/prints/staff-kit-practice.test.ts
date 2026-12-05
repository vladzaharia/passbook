import { env } from 'cloudflare:test';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { pdfText } from './pdf-read.ts';
import { renderPracticePack } from './staff-kit-practice.ts';
import { practiceInput } from './staff-kit-practice-fixtures.ts';

const render = (load: 'min' | 'typical' | 'max', paper: 'letter' | 'tabloid' = 'letter') =>
  renderPracticePack(env.ASSETS, practiceInput(load, paper), { greyscale: false });

describe('the Practice pack', () => {
  it('is titled Rehearsal Guide by default and prints Test only', async () => {
    const bytes = await render('typical');
    expect((await PDFDocument.load(bytes)).getTitle()).toBe('Rehearsal Guide');
    const text = await pdfText(bytes);
    expect(text).toContain('Test only');
    expect(text).toContain('246 810');
  });

  it('takes the org title', async () => {
    const bytes = await render('max');
    expect((await PDFDocument.load(bytes)).getTitle()).toBe('Northwind Staff Rehearsal Guide');
  });

  it('keeps a Scanner-only pack with two templates to 10 Letter pages', async () => {
    expect((await PDFDocument.load(await render('min'))).getPageCount()).toBeLessThanOrEqual(10);
  });

  it('goes compact so a maximal pack stays short', async () => {
    expect((await PDFDocument.load(await render('max'))).getPageCount()).toBeLessThanOrEqual(18);
  });

  it('has a Lobby round only with a kiosk role', async () => {
    expect(await pdfText(await render('min'))).not.toContain('Lobby');
    expect(await pdfText(await render('typical'))).toContain('Lobby');
  });

  it('renders on Tabloid', async () => {
    expect(
      (await PDFDocument.load(await render('typical', 'tabloid'))).getPageCount(),
    ).toBeGreaterThan(0);
  });

  it('prints no code and no scan line for a template with no kit pass', async () => {
    const input = practiceInput('min');
    const withCodes = await pdfText(
      await renderPracticePack(env.ASSETS, input, { greyscale: false }),
    );
    const bare = await pdfText(
      await renderPracticePack(
        env.ASSETS,
        { ...input, codes: { ...input.codes, byTemplate: {} } },
        { greyscale: false },
      ),
    );
    const lines = (s: string) => s.split('Scan the code on the card').length - 1;
    expect(lines(withCodes)).toBeGreaterThan(0);
    expect(lines(bare)).toBeLessThan(lines(withCodes));
  });
});
