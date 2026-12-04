import { type PaperSize, resolvePaper } from '../../../passkit/template/paper.ts';
import { blueprintPass, SCAN_CODE } from '../../../passkit/template/paper-blueprint-fixtures.ts';
import { paperContent } from '../../../passkit/template/paper-content-static.ts';
import { toSvg } from '../../../shared/pass-view/barcode-svg.ts';
import { assets, generic } from '../../../shared/pass-view/fixtures/index.ts';
import { normalize } from '../../../shared/pass-view/index.ts';
import { DEMO_PRINT_CODE } from '../../../shared/print-code.ts';
import { drawPaperCode } from '../../paper/drawing.ts';
import type { TicketProps } from '../../paper/ticket.tsx';
import type { FormsData } from './types.ts';

async function ticket(size: PaperSize): Promise<TicketProps> {
  const { passJson, manifest, personalization } = await blueprintPass('henrys-blue');
  const design = resolvePaper({ schema: 1, size, barcode: 'qr', kind: 'membership' });
  return {
    content: paperContent({ passJson, manifest, personalization, design, scanCode: SCAN_CODE }),
    design,
    code: DEMO_PRINT_CODE,
    drawing: drawPaperCode(toSvg, 'qr', DEMO_PRINT_CODE),
    mark: 'full',
  };
}

/** Preview data for one template: what the training pages and tests draw. */
export async function formsFixture(): Promise<FormsData> {
  return {
    org: { name: 'Northwind Climbing', color: '#b5400a' },
    template: 'Day pass',
    holder: 'Robin Practice',
    rows: [
      { label: 'Name', value: 'Robin Practice' },
      { label: 'Valid', value: 'Thu 3 Dec 2026' },
      { label: 'Until', value: 'Midnight' },
    ],
    view: normalize(generic, {
      assets,
      now: new Date('2026-10-31T12:00:00Z'),
      timeZone: 'America/Los_Angeles',
    }),
    card: await ticket('cr80'),
    paper: await ticket('letter'),
    testNotice: 'Test pass. It is not real and will be deleted.',
  };
}
