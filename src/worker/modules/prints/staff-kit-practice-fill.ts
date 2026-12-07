import type { Pen } from './pdf-kit.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import type { KitItem } from './staff-kit-model.ts';
import type { Flow } from './staff-kit-practice-flow.ts';

/** The share of a continuation page's content area that real content must reach. */
export const MIN_FILL = 0.25;

function bottom(pen: Pen, i: KitItem): number | null {
  switch (i.k) {
    case 'rect':
    case 'code':
    case 'image':
    case 'buddy':
      return i.box.y + i.box.h;
    case 'text':
      return i.y + pen.lineHeight(i.st);
    case 'line':
      return Math.max(i.y1, i.y2);
    case 'poly':
      return Math.max(...i.pts.map((p) => p[1]));
    case 'icon':
      return i.y + i.size;
    default:
      return null;
  }
}

const isText = (t: object): t is Extract<KitItem, { k: 'text' }> => 'k' in t && t.k === 'text';

/** Continuation pages whose real content (not trainer lines, the Buddy or sign-off) fills less than `MIN_FILL`. */
export function lightPages(f: Flow, pen: Pen): { page: number; title: string; fill: number }[] {
  const out: { page: number; title: string; fill: number }[] = [];
  const end = contentBottom(f.g);
  for (const s of f.sections)
    s.pages.forEach((page, n) => {
      const t = s.titles[n];
      if (n === 0 || !t || !isText(t)) return;
      const top = t.y + pen.lineHeight(t.st);
      let low = top;
      for (const it of page.items) {
        if (f.fillers.has(it)) continue;
        const b = bottom(pen, it);
        if (b !== null && b > top && b <= end) low = Math.max(low, b);
      }
      const fill = (low - top) / (end - top);
      if (fill < MIN_FILL) out.push({ page: f.pages.indexOf(page) + 1, title: t.text, fill });
    });
  return out;
}
