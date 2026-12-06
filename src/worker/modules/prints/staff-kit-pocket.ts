import { Duplex, PDFDocument, PrintScaling } from 'pdf-lib';
import { type AssetSource, embedFonts } from './pdf-fonts.ts';
import { COLORS, Pen, PT } from './pdf-kit.ts';
import { drawItems } from './staff-kit-draw.ts';
import type { KitMeta } from './staff-kit-furniture.ts';
import { type KitItem, KitPage } from './staff-kit-model.ts';
import { drawBack, drawFront } from './staff-kit-pocket-face.ts';
import { type CardContent, type CardStock, FACE } from './staff-kit-pocket-ui.ts';
import { KIT_PAPER_MM, type KitPaperId, pt } from './staff-kit-tokens.ts';

/** Everything the pocket cards print: one entry of `cards` per piece, copies already expanded. */
export interface CardsInput {
  meta: KitMeta;
  stock: CardStock;
  paper: KitPaperId;
  cards: CardContent[];
}

/** A badge insert piece is one 3 x 4 in panel folded over: the back at the left, the front at the right. */
export const PIECE = { w: FACE.badge_insert.w * 2, h: FACE.badge_insert.h } as const;
/** Between two pieces on a sheet. */
export const PIECE_GAP = 12.7;
const MARK_OFFSET = 3.175;
const MARK_LEN = 6.35;
const MARK_W = pt(0.25);

/** The same items moved by (dx, dy). */
export function offsetItems(items: readonly KitItem[], dx: number, dy: number): KitItem[] {
  return items.map((it): KitItem => {
    switch (it.k) {
      case 'rect':
        return { ...it, box: { ...it.box, x: it.box.x + dx, y: it.box.y + dy } };
      case 'text':
      case 'icon':
        return { ...it, x: it.x + dx, y: it.y + dy };
      case 'line':
        return { ...it, x1: it.x1 + dx, y1: it.y1 + dy, x2: it.x2 + dx, y2: it.y2 + dy };
      case 'poly':
        return { ...it, pts: it.pts.map(([x, y]): [number, number] => [x + dx, y + dy]) };
      case 'path':
        return { ...it, at: { x: (it.at?.x ?? 0) + dx, y: (it.at?.y ?? 0) + dy } };
      case 'code':
      case 'image':
      case 'buddy':
        return { ...it, box: { ...it.box, x: it.box.x + dx, y: it.box.y + dy } };
      case 'credit':
        return { ...it, right: it.right + dx, baseline: it.baseline + dy };
    }
  });
}

/** Crop marks at the four corners of a piece and dashed fold ticks above and below, all in the margins. */
function marks(page: KitPage, x: number, y: number, seen: Set<string>) {
  const put = (x1: number, y1: number, x2: number, y2: number, dash?: [number, number]) => {
    const key = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)]
      .map((n) => n.toFixed(2))
      .join(',');
    if (seen.has(key)) return;
    seen.add(key);
    page.line(x1, y1, x2, y2, COLORS.ink, MARK_W, dash);
  };
  const far = MARK_OFFSET + MARK_LEN;
  for (const cx of [x, x + PIECE.w]) {
    const s = cx === x ? -1 : 1;
    for (const cy of [y, y + PIECE.h]) {
      const t = cy === y ? -1 : 1;
      put(cx + s * MARK_OFFSET, cy, cx + s * far, cy);
      put(cx, cy + t * MARK_OFFSET, cx, cy + t * far);
    }
  }
  const fx = x + FACE.badge_insert.w;
  for (const [a, b] of [
    [y - MARK_OFFSET, y - far],
    [y + PIECE.h + MARK_OFFSET, y + PIECE.h + far],
  ] as const)
    put(fx, a, fx, b, [1, 0.8]);
}

/** Two pieces per sheet, centred: on Letter 1.25 in at the sides and top, 0.5 in between. */
function sheet(pen: Pen, input: CardsInput, pair: readonly CardContent[]): KitPage {
  const size = KIT_PAPER_MM[input.paper];
  const page = new KitPage(pen, size);
  const x = (size.w - PIECE.w) / 2;
  const y0 = (size.h - (2 * PIECE.h + PIECE_GAP)) / 2;
  const seen = new Set<string>();
  for (const [i, c] of pair.entries()) {
    const y = y0 + i * (PIECE.h + PIECE_GAP);
    const back = new KitPage(pen, FACE.badge_insert);
    drawBack(back, 'badge_insert', input.meta, c);
    const front = new KitPage(pen, FACE.badge_insert);
    drawFront(front, 'badge_insert', input.meta, c);
    page.items.push(...offsetItems(back.items, x, y));
    page.items.push(...offsetItems(front.items, x + FACE.badge_insert.w, y));
    marks(page, x, y, seen);
  }
  return page;
}

/** The laid-out pages: sheets of two pieces, or a front and a back page per CR80 card. */
export function layoutPocketCards(pen: Pen, input: CardsInput): KitPage[] {
  if (input.stock === 'cr80') {
    return input.cards.flatMap((c) => {
      const front = new KitPage(pen, FACE.cr80);
      drawFront(front, 'cr80', input.meta, c);
      const back = new KitPage(pen, FACE.cr80);
      drawBack(back, 'cr80', input.meta, c);
      return [front, back];
    });
  }
  const sheets: KitPage[] = [];
  for (let i = 0; i < input.cards.length; i += 2)
    sheets.push(sheet(pen, input, input.cards.slice(i, i + 2)));
  return sheets;
}

/** Renders the pocket cards as one PDF at the stock's size. */
export async function renderPocketCards(
  assets: AssetSource,
  input: CardsInput,
  opts: { greyscale: boolean },
): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const size = KIT_PAPER_MM[input.paper];
  const state = { lossy: false };
  const probe = await embedFonts(doc, assets, true);
  const scratch = doc.addPage([size.w * PT, size.h * PT]);
  const pages = layoutPocketCards(new Pen(scratch, probe, opts.greyscale, state, size.h), input);
  doc.removePage(0);
  for (const p of pages) {
    const page = doc.addPage([p.size.w * PT, p.size.h * PT]);
    drawItems(new Pen(page, probe, opts.greyscale, state, p.size.h), p.items);
  }
  doc.setTitle(`${input.meta.orgName} pocket cards`);
  doc.setProducer('PassBook');
  const prefs = doc.catalog.getOrCreateViewerPreferences();
  prefs.setPrintScaling(PrintScaling.None);
  prefs.setPickTrayByPDFSize(true);
  prefs.setDuplex(Duplex.Simplex);
  return doc.save();
}
