import { type PaperSize, resolvePaper } from '../../../passkit/template/paper.ts';
import { blueprintPass, SCAN_CODE } from '../../../passkit/template/paper-blueprint-fixtures.ts';
import { paperContent } from '../../../passkit/template/paper-content-static.ts';
import { toSvg } from '../../../shared/pass-view/barcode-svg.ts';
import { assets } from '../../../shared/pass-view/fixtures/index.ts';
import { normalize } from '../../../shared/pass-view/index.ts';
import { DEMO_PRINT_CODE } from '../../../shared/print-code.ts';
import { drawPaperCode } from '../../paper/drawing.ts';
import type { TicketProps } from '../../paper/ticket.tsx';
import type { FormsData } from './types.ts';

const NOW = new Date('2026-10-31T12:00:00Z');
const ZONE = 'America/Los_Angeles';
const HOLDER = 'Robin Practice';

/** One neutral blueprint and one holder drive all five forms. */
export async function formsFixture(): Promise<FormsData> {
  const { passJson, manifest, personalization } = await blueprintPass('starter-day-pass', {
    memberName: HOLDER,
  });
  const ticket = (size: PaperSize): TicketProps => {
    const design = resolvePaper({ schema: 1, size, barcode: 'qr', kind: 'membership' });
    return {
      content: paperContent({ passJson, manifest, personalization, design, scanCode: SCAN_CODE }),
      design,
      code: DEMO_PRINT_CODE,
      drawing: drawPaperCode(toSvg, 'qr', DEMO_PRINT_CODE),
      mark: 'full',
    };
  };
  return {
    org: { name: 'Northwind Climbing', color: '#b5400a' },
    template: manifest.name,
    holder: HOLDER,
    passJson,
    view: normalize(passJson, { assets, now: NOW, timeZone: ZONE }),
    now: NOW,
    timeZone: ZONE,
    card: ticket('cr80'),
    paper: ticket('letter'),
  };
}
