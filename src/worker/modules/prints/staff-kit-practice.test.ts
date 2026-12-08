import { env } from 'cloudflare:test';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { SCAN_REASON_COPY } from '../../../shared/copy/scan.ts';
import { embedFonts } from './pdf-fonts.ts';
import { Pen, PT } from './pdf-kit.ts';
import { pdfText } from './pdf-read.ts';
import { layoutPracticePack, renderPracticePack } from './staff-kit-practice.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { practiceInput, practiceInputAll } from './staff-kit-practice-fixtures.ts';
import { TEXT } from './staff-kit-practice-rounds.ts';
import { KIT_PAPER_MM } from './staff-kit-tokens.ts';

const render = (load: 'min' | 'typical' | 'max', paper: 'letter' | 'tabloid' = 'letter') =>
  renderPracticePack(env.ASSETS, practiceInput(load, paper), { greyscale: false });

describe('the Practice pack', () => {
  it('is titled Rehearsal Guide by default and prints Test only', async () => {
    const bytes = await render('typical');
    expect((await PDFDocument.load(bytes)).getTitle()).toBe('Rehearsal Guide');
    const text = await pdfText(bytes);
    expect(text).toContain('Test only');
    expect(text).toMatch(/Printed [^\n]*\bPST\b/);
    expect(text).toContain('246 810');
  });

  it('takes the org title', async () => {
    const bytes = await render('max');
    expect((await PDFDocument.load(bytes)).getTitle()).toBe('Northwind Staff Rehearsal Guide');
  });

  it('keeps a Scanner-only pack with two templates to 21 Letter pages', async () => {
    expect((await PDFDocument.load(await render('min'))).getPageCount()).toBeLessThanOrEqual(21);
  });

  it('goes compact so a maximal pack stays short', async () => {
    expect((await PDFDocument.load(await render('max'))).getPageCount()).toBeLessThanOrEqual(34);
  });

  it('rehearses the new module steps and the BadgeIn approval with every module on', async () => {
    const bytes = await renderPracticePack(env.ASSETS, practiceInputAll(), { greyscale: false });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeLessThanOrEqual(38);
    const text = (await pdfText(bytes)).replace(/\s+/g, ' ');
    for (const id of ['scanner.m_livecode', 'scanner.m_marquee', 'approval.badge'])
      expect(text, id).toContain((TEXT[id]?.title ?? id).replace(/\s+/g, ' '));
    expect(text).not.toMatch(/[{}]/);
  });

  it('prints the Test pass body whole, wrapped and never cut', async () => {
    const text = (await pdfText(await render('max'))).replace(/\s+/g, ' ');
    expect(text).toContain(SCAN_REASON_COPY.test_pass.headline);
    expect(text).toContain(SCAN_REASON_COPY.test_pass.sub.replace(/\s+/g, ' '));
    // Long org names truncate in headers and on pass faces; the Test pass words never do.
    const words = `${SCAN_REASON_COPY.test_pass.headline} ${SCAN_REASON_COPY.test_pass.sub}`;
    for (const [, cut] of text.matchAll(/(\S+ \S+)…/g)) expect(words).not.toContain(cut);
  });

  it('prints no placeholder braces', async () => {
    for (const load of ['min', 'typical', 'max'] as const)
      expect(await pdfText(await render(load))).not.toMatch(/[{}]/);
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

  it('keeps every Trainer box in one right-hand column', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    const size = KIT_PAPER_MM.letter;
    const probe = await embedFonts(doc, env.ASSETS, true);
    const pen = new Pen(
      doc.addPage([size.w * PT, size.h * PT]),
      probe,
      false,
      { lossy: false },
      size.h,
    );
    const flow = layoutPracticePack(pen, 'letter', practiceInput('typical'));
    // G Accepted passes signs off with its own Trainer strip, outside the round tables.
    const g = flow.sections.find((s) => s.name === MEET_COPY.accepted.title)?.pages ?? [];
    const xs = new Set<number>();
    for (const p of flow.pages.filter((q) => !g.includes(q)))
      for (const it of p.items)
        if (it.k === 'text' && it.text === 'Trainer') xs.add(Math.round(it.x * 100));
    expect(xs.size).toBe(1);
  });
});
