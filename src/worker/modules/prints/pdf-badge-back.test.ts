import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { PAPER_SPECS } from '../../../passkit/template/paper.ts';
import { backText } from '../../../web/paper/badge-back.ts';
import { badgeLayout } from '../../../web/paper/badge-layout.ts';
import { footMeta } from '../../../web/paper/ticket-text.ts';
import { type PdfPage, readPdf } from './pdf-read.ts';
import { renderPdf } from './pdf-render.ts';
import { sheet } from './pdf-render-fixtures.ts';

const MM = 25.4 / 72;
const LONG = [
  'support@harbourlights-festival.example.nz',
  '+64 4 555 0123 or reply to your confirmation email',
];

/** Each drawn string with its baseline in mm from the page top. */
function baselines(page: PdfPage): { text: string; y: number }[] {
  const ys = [...page.content.matchAll(/1 0 0 1 [\d.-]+ ([\d.-]+) Tm/g)].map(
    (m) => page.size.h * MM - Number(m[1]) * MM,
  );
  return page.lines.map((text, i) => ({ text, y: ys[i] ?? Number.NaN }));
}

describe('the footer of a photo card back', () => {
  it.each(['cr80', 'cr80p'] as const)('%s: the PDF draws the line the page picks', async (size) => {
    const s = sheet('badge', size);
    const spec = PAPER_SPECS[size];
    const L = badgeLayout(spec.widthMm, spec.heightMm);
    const want = backText(s.content, footMeta(s.content, s.issued), s.mark, L);
    const bytes = await renderPdf([s], { assets: env.ASSETS });
    const back = baselines((await readPdf(bytes))[1] as PdfPage);
    expect(back.some((l) => l.text === want.meta)).toBe(true);
  });
});

describe('the back of a portrait photo card', () => {
  const FOOT_SIZE = 1.9;

  it.each([
    ['badge', ['hello@harbourlights.nz', '+64 4 555 0123']],
    ['badge', LONG],
    ['credential', ['hello@harbourlights.nz', '+64 4 555 0123']],
    ['credential', LONG],
  ] as const)('%s: help text ends clear of the footer (%j)', async (kind, help) => {
    const bytes = await renderPdf([sheet(kind, 'cr80p', { content: { help: [...help] } })], {
      assets: env.ASSETS,
    });
    const back = baselines((await readPdf(bytes))[1] as PdfPage);
    const first = back.findIndex((l) => l.text.includes(help[0]?.slice(0, 8) ?? '?'));
    const foot = back.findIndex((l) => l.text.startsWith('Print '));
    expect(first).toBeGreaterThan(-1);
    expect(foot).toBeGreaterThan(first);
    const lastHelp = back[foot - 1] as { y: number };
    expect((back[foot] as { y: number }).y - lastHelp.y).toBeGreaterThanOrEqual(FOOT_SIZE);
  });

  it('the code box holds the symbol and the note starts below it', () => {
    const spec = PAPER_SPECS.cr80p;
    for (const roleLines of [1, 2]) {
      const L = badgeLayout(spec.widthMm, spec.heightMm, roleLines);
      expect(L.code.y + L.code.h).toBeLessThanOrEqual(L.note.y);
      expect(L.code.h).toBeGreaterThanOrEqual((spec.qrMm * 33) / 25);
    }
  });

  it('landscape keeps its layout', () => {
    const spec = PAPER_SPECS.cr80;
    const L = badgeLayout(spec.widthMm, spec.heightMm);
    expect(L.helpLines).toBe(4);
    expect(L.note).toMatchObject({ x: 46.5, y: 6 });
  });
});
