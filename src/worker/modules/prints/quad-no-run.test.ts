import { env } from 'cloudflare:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { type PaperKind, type PaperSize, resolvePaper } from '../../../passkit/template/paper.ts';
import { drawPaperCode } from '../../../shared/paper-drawing.ts';
import { toSvg } from '../../../shared/pass-view/barcode-svg.ts';
import { DEMO_PRINT_CODE } from '../../../shared/print-code.ts';
import { PaperTicket } from '../../../web/paper/ticket.tsx';
import { readPdf } from './pdf-read.ts';
import { renderPdf } from './pdf-render.ts';
import { SAMPLE_QUAD, sheet } from './pdf-render-fixtures.ts';

/** Eight code characters in a row: the QuadCode run together, which no print may draw. */
const RUN = /[2-9CFHJKMPRTVWX]{8}/;
const CASES: [PaperKind, PaperSize][] = [
  ['membership', 'cr80'],
  ['membership', 'cr80p'],
  ['admission', 'a4'],
  ['admission', 'half'],
  ['admission', 'stub'],
  ['badge', 'cr80'],
];

describe('no print draws the QuadCode as one run of eight', () => {
  it.each(CASES)('PDF text, %s on %s', async (kind, size) => {
    const pages = await readPdf(await renderPdf([sheet(kind, size)], { assets: env.ASSETS }));
    const lines = pages.flatMap((p) => p.lines);
    expect(lines).toContain(SAMPLE_QUAD.split(' ')[0]);
    for (const l of lines) expect(l.replace(/ /g, '')).not.toMatch(RUN);
  });

  it.each(CASES)('print page markup, %s on %s', (kind, size) => {
    const sh = sheet(kind, size);
    const design = resolvePaper({ schema: 1, size, barcode: sh.design.barcode });
    const out = renderToStaticMarkup(
      createElement(PaperTicket, {
        mark: 'full',
        content: sh.content,
        design,
        quad: SAMPLE_QUAD,
        drawing: drawPaperCode(toSvg, design.barcode, DEMO_PRINT_CODE),
      }),
    );
    const text = out.replace(/<[^>]*>/g, ' ');
    for (const word of text.split(/\s+/)) expect(word).not.toMatch(RUN);
    expect(out).not.toContain(DEMO_PRINT_CODE.slice(0, 8));
  });
});
