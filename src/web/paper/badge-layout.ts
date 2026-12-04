/**
 * The photo-led card (badge, credential, ID): front with the photo, name and details, back with the
 * code. Boxes in mm from the card's top-left corner, shared by the page and the PDF. Landscape and
 * portrait differ only here.
 */

import type { PaperContent } from '../../passkit/template/paper-content.ts';
import type { Box } from '../../passkit/template/paper-geometry.ts';
import { join } from './ticket-text-base.ts';
import { idDetails } from './ticket-text-kinds.ts';

export interface BadgeLayout {
  portrait: boolean;
  plate: Box;
  kicker: Box;
  photo: Box;
  name: Box & { lines: number; size: number };
  role: Box & { lines: number };
  details: Box & { lines: number };
  /** Back: the area the code is centred in, and the text beside or under it. */
  code: Box;
  note: Box;
  /** Most lines the help text may take on the back, so it ends above the footer. */
  helpLines: number;
}

/** The detail lines that fit between `top` and the card's bottom margin. */
const linesFrom = (top: number, h: number) => Math.max(1, Math.floor((h - 3.5 - top) / 3.1));

export function badgeLayout(w: number, h: number, roleLines = 1): BadgeLayout {
  const portrait = h > w;
  const roleH = 3.6 * roleLines + 0.4;
  if (portrait) {
    const top = 63.5 + roleH + 1.2;
    return {
      portrait,
      plate: { x: 4, y: 4, w: 8, h: 8 },
      kicker: { x: 15, y: 6.2, w: w - 19, h: 4 },
      photo: { x: (w - 34) / 2, y: 15, w: 34, h: 34 },
      name: { x: 4, y: 52.5, w: w - 8, h: 10, lines: 2, size: 4.4 },
      role: { x: 4, y: 63.5, w: w - 8, h: roleH, lines: roleLines },
      details: { x: 4, y: top, w: w - 8, h: h - 3.5 - top, lines: linesFrom(top, h) },
      // The code box holds the 39.6 mm symbol; the note gets the rest. Its stack (typed code, the
      // rule line, two help lines) plus the 9 mm footer is 36 mm, so it starts no lower than 45.5.
      code: { x: 4, y: 4, w: w - 8, h: 40 },
      note: { x: 4, y: 45.5, w: w - 8, h: h - 49.5 },
      helpLines: 2,
    };
  }
  const top = 26 + roleH + 1.2;
  return {
    portrait,
    plate: { x: 4, y: 4, w: 8, h: 8 },
    kicker: { x: 15, y: 6.2, w: w - 19, h: 4 },
    photo: { x: 4, y: 15, w: 31, h: 31 },
    name: { x: 39, y: 15, w: w - 43, h: 10, lines: 2, size: 4.4 },
    role: { x: 39, y: 26, w: w - 43, h: roleH, lines: roleLines },
    details: { x: 39, y: top, w: w - 43, h: h - 3.5 - top, lines: linesFrom(top, h) },
    // The note starts where the tile's quiet zone ends and shares the symbol's centre line.
    code: { x: 4, y: 4, w: 40, h: h - 8 },
    note: { x: 46.5, y: 6, w: w - 50.5, h: h - 12 },
    helpLines: 4,
  };
}

/** Whether "Powered by", the mark and the name fit beside the print line in a `w` mm note; else the mark alone. */
export const creditFits = (w: number, meta: string): boolean => meta.length * 1.1 + 26 <= w;

/** What the front says: the name, the role line under it and the detail lines. */
export function badgeFront(c: PaperContent): { name: string; role?: string; details: string[] } {
  const d = idDetails(c);
  const role =
    c.kind === 'credential' ? c.info.credential : d.find((r) => r.label === 'Role')?.text;
  const rest = d.filter(
    (r) => r.label !== 'Role' && !(c.kind === 'credential' && r.label === 'Name'),
  );
  const lines = rest.filter((r) => r.label !== 'Holder').map((r) => `${r.label}: ${r.text}`);
  return {
    name: c.holder ?? c.title,
    ...(role ? { role: join(role) } : {}),
    details: lines,
  };
}
