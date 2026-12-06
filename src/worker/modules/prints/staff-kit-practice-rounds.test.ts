import { env } from 'cloudflare:test';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { pdfText } from './pdf-read.ts';
import { renderPracticePack } from './staff-kit-practice.ts';
import { practiceInput } from './staff-kit-practice-fixtures.ts';

const render = (load: 'min' | 'typical' | 'max') =>
  renderPracticePack(env.ASSETS, practiceInput(load, 'letter'), { greyscale: false });

describe('the practice rounds and drill pages', () => {
  it('prints the Situations drill with its columns and no braces', async () => {
    const text = await pdfText(await render('typical'));
    expect(text).toContain('Situations drill');
    expect(text).toContain('GUEST SAYS');
    expect(text).not.toMatch(/[{}]/);
  });

  it('keeps the page counts inside the pack budgets', async () => {
    const counts = await Promise.all(
      (['min', 'typical', 'max'] as const).map(async (l) =>
        (await PDFDocument.load(await render(l))).getPageCount(),
      ),
    );
    expect(counts[0]).toBeLessThanOrEqual(10);
    expect(counts[1]).toBeLessThanOrEqual(16);
    expect(counts[2]).toBeLessThanOrEqual(18);
  });
});
