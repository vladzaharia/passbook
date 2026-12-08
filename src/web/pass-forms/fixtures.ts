import { type PaperSize, resolvePaper } from '../../passkit/template/paper.ts';
import { blueprintPass, SCAN_CODE } from '../../passkit/template/paper-blueprint-fixtures.ts';
import { paperContent } from '../../passkit/template/paper-content-static.ts';
import { toSvg } from '../../shared/pass-view/barcode-svg.ts';
import { normalize } from '../../shared/pass-view/index.ts';
import { DEMO_PRINT_CODE } from '../../shared/print-code.ts';
import { DEMO_QUAD_CODE } from '../../shared/quad-code.ts';
import { drawPaperCode } from '../paper/drawing.ts';
import type { TicketProps } from '../paper/ticket.tsx';
import type { FormsData } from './types.ts';

const ORG = { name: 'Northwind Climbing', color: '#b5400a' };
const svg = (body: string, w: number, h: number) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`)}`;
const MARK = svg(
  `<rect width="96" height="96" rx="22" fill="${ORG.color}"/><path d="M26 70V26h10l24 30V26h10v44H60L36 40v30z" fill="#fff"/>`,
  96,
  96,
);
const ART = svg(
  `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${ORG.color}"/><stop offset="1" stop-color="#1f2a44"/></linearGradient></defs><rect width="780" height="780" fill="url(#g)"/><path d="M0 560l180-190 140 120 190-260 270 330v220H0z" fill="#fff" fill-opacity=".16"/>`,
  780,
  780,
);
/** Inline art for the blueprint's image slots, so no form asks the scanner origin for a file. */
const ASSETS: Record<string, string> = Object.fromEntries(
  ['icon.png', 'icon@2x.png', 'logo.png', 'logo@2x.png', 'logo@3x.png', 'primaryLogo@2x.png'].map(
    (k) => [k, MARK],
  ),
);
ASSETS['strip@2x.png'] = ART;
ASSETS['artwork@2x.png'] = ART;
const NOW = new Date('2026-10-31T12:00:00Z');
const ZONE = 'America/Los_Angeles';
const HOLDER = 'Robin Practice';

/** One neutral blueprint and one holder drive all five forms. */
export async function formsFixture(): Promise<FormsData> {
  const built = await blueprintPass('starter-day-pass', { memberName: HOLDER });
  const { manifest, personalization } = built;
  // The blueprint's stand-in organisation becomes the one org every form shows.
  const passJson = { ...built.passJson, organizationName: ORG.name, logoText: ORG.name };
  const ticket = (size: PaperSize): TicketProps => {
    const design = resolvePaper({ schema: 1, size, barcode: 'qr', kind: 'membership' });
    return {
      content: paperContent({ passJson, manifest, personalization, design, scanCode: SCAN_CODE }),
      design,
      quad: DEMO_QUAD_CODE,
      drawing: drawPaperCode(toSvg, 'qr', DEMO_PRINT_CODE),
      mark: 'full',
    };
  };
  return {
    org: ORG,
    template: manifest.name,
    holder: HOLDER,
    passJson,
    view: normalize(passJson, { assets: ASSETS, now: NOW, timeZone: ZONE }),
    now: NOW,
    timeZone: ZONE,
    card: ticket('cr80'),
    paper: ticket('letter'),
  };
}
