import { env } from 'cloudflare:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { type PaperKind, type PaperSize, resolvePaper } from '../../../passkit/template/paper.ts';
import { drawPaperCode } from '../../../shared/paper-drawing.ts';
import { toSvg } from '../../../shared/pass-view/barcode-svg.ts';
import { PaperTicket } from '../../../web/paper/ticket.tsx';
import { readPdf } from './pdf-read.ts';
import { renderPdf } from './pdf-render.ts';
import { SAMPLE_CODE, SAMPLE_QUAD, sheet } from './pdf-render-fixtures.ts';

const GROUPS = new Set(SAMPLE_QUAD.split(' '));

/** Distinct rows of code groups in the PDF: the baselines of every group drawn. */
async function pdfRows(kind: PaperKind, size: PaperSize): Promise<number> {
  const pages = await readPdf(await renderPdf([sheet(kind, size)], { assets: env.ASSETS }));
  const ys: string[] = [];
  const page = {
    content: pages.map((q) => q.content).join('\n'),
    lines: pages.flatMap((q) => q.lines),
  };
  const at = [...(page.content ?? '').matchAll(/1 0 0 1 [\d.-]+ ([\d.-]+) Tm|<[0-9a-f]+>\s*Tj/gi)];
  let y = '';
  let line = 0;
  for (const m of at) {
    if (m[1] !== undefined) y = m[1];
    else if (GROUPS.has(page?.lines[line++] ?? '')) ys.push(Number(y).toFixed(2));
  }
  return new Set(ys).size;
}

function webRows(kind: PaperKind, size: PaperSize): number {
  const sh = sheet(kind, size);
  const design = resolvePaper({ schema: 1, size, barcode: sh.design.barcode });
  const out = renderToStaticMarkup(
    createElement(PaperTicket, {
      mark: 'full',
      content: sh.content,
      design,
      quad: SAMPLE_QUAD,
      drawing: drawPaperCode(toSvg, design.barcode, SAMPLE_CODE),
    }),
  );
  return (out.match(/class="pp-row"/g) ?? []).length;
}

describe('the QuadCode has one arrangement on the PDF and the print page', () => {
  it.each([
    ['membership', 'cr80', 'card landscape'],
    ['membership', 'cr80p', 'card portrait'],
    ['admission', 'a4', 'full ticket'],
    ['admission', 'half', 'small ticket'],
    ['admission', 'stub', 'stub'],
  ] as [PaperKind, PaperSize, string][])(
    '%s on %s (%s): two groups, one row or two',
    async (kind, size) => {
      const pdf = await pdfRows(kind, size);
      expect([1, 2]).toContain(pdf);
      expect(webRows(kind, size)).toBe(pdf);
    },
  );
});
