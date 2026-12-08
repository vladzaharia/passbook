// Marketing pages name a feature mark with a comment token; the build fills in the generated SVG.
// So a mark swap in assets/brands (then `npm run gen`) reaches the site with no markup edit.
//   <!--mark:ID-->        the foil mark          <!--mark:ID:mono-->  the mono mark (currentColor)
//   <!--glyph:ID-->       the ticket glyph, 24-box, for a card face
import type { BrandMarkData } from '../../src/generated/brand-marks/types.ts';

type Marks = Readonly<Record<string, Pick<BrandMarkData, 'mark' | 'mono' | 'ticket'>>>;

const TOKEN = /<!--(mark|glyph):([a-z]+)(?::(mono))?-->/g;
const GLYPH_OPEN = '<g transform="translate(9 8) scale(1.25)">';

/** The SVG as page markup: decorative, no namespace attribute (the page source carries no URL). */
function decorative(svg: string): string {
  return svg
    .replace(/ xmlns="[^"]*"/, '')
    .replace(/^<svg/, '<svg aria-hidden="true" focusable="false"');
}

function glyph(ticket: string): string {
  const start = ticket.indexOf(GLYPH_OPEN);
  const end = ticket.lastIndexOf('</g></svg>');
  if (start < 0 || end < start) throw new Error('ticket has no glyph group');
  const inner = ticket.slice(start + GLYPH_OPEN.length, end);
  return `<svg class="fx-glyph" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">${inner}</svg>`;
}

export function inlineMarks(html: string, marks: Marks): string {
  return html.replace(TOKEN, (_all, kind: string, id: string, variant?: string) => {
    const brand = marks[id];
    if (!brand) throw new Error(`marketing mark token: no brand "${id}"`);
    const svg = kind === 'glyph' ? brand.ticket : variant ? brand.mono : brand.mark;
    if (!svg)
      throw new Error(`marketing mark token: "${id}" has no ${kind}${variant ? ' mono' : ''}`);
    return kind === 'glyph' ? glyph(svg) : decorative(svg);
  });
}
