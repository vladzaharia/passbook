import { env } from 'cloudflare:test';
import { PDFDocument } from 'pdf-lib';
import { embedFonts } from './pdf-fonts.ts';
import { Pen } from './pdf-kit.ts';
import type { KitItem } from './staff-kit-model.ts';
import { KIT_PAPER_MM } from './staff-kit-tokens.ts';

export async function pen() {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const fonts = await embedFonts(doc, env.ASSETS, true);
  const dim = KIT_PAPER_MM.letter;
  const page = doc.addPage([dim.w * 2.8346, dim.h * 2.8346]);
  return new Pen(page, fonts, false, { lossy: false }, dim.h);
}

export const textsOf = (items: readonly KitItem[]) =>
  items.flatMap((i) => (i.k === 'text' ? [i.text] : []));
export const iconsOf = (items: readonly KitItem[]) =>
  items.flatMap((i) => (i.k === 'icon' ? [i.name] : []));

/** x, y, right and bottom of every item that puts ink down. */
export function boundsOf(p: Pen, items: readonly KitItem[]) {
  return items.map((i) => {
    switch (i.k) {
      case 'rect':
        return { x: i.box.x, y: i.box.y, r: i.box.x + i.box.w, b: i.box.y + i.box.h, i };
      case 'text': {
        const w = p.measure(i.text, i.st);
        const bw = i.boxW ?? w;
        const x =
          i.align === 'center' ? i.x + (bw - w) / 2 : i.align === 'right' ? i.x + bw - w : i.x;
        return { x, y: i.y, r: x + w, b: i.y + p.lineHeight(i.st), i };
      }
      case 'line':
        return {
          x: Math.min(i.x1, i.x2),
          y: Math.min(i.y1, i.y2),
          r: Math.max(i.x1, i.x2),
          b: Math.max(i.y1, i.y2),
          i,
        };
      case 'poly': {
        const xs = i.pts.map((q) => q[0]);
        const ys = i.pts.map((q) => q[1]);
        return {
          x: Math.min(...xs),
          y: Math.min(...ys),
          r: Math.max(...xs),
          b: Math.max(...ys),
          i,
        };
      }
      case 'icon':
        return { x: i.x, y: i.y, r: i.x + i.size, b: i.y + i.size, i };
      default:
        return { x: 0, y: 0, r: 0, b: 0, i };
    }
  });
}
