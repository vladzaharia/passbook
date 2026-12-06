import { Duplex, PDFDocument, PrintScaling } from 'pdf-lib';
import { type AssetSource, embedFonts } from './pdf-fonts.ts';
import { COLORS, Pen, PT } from './pdf-kit.ts';
import { CARD_COPY } from './staff-kit-cards-copy.ts';
import { drawItems } from './staff-kit-draw.ts';
import { footer, type KitMeta, runningHead } from './staff-kit-furniture.ts';
import { KitPage } from './staff-kit-model.ts';
import { offsetItems } from './staff-kit-pocket.ts';
import { blankLine, checkLine, cutText, drawLines } from './staff-kit-pocket-ui.ts';
import {
  type Grid,
  gridOfPage,
  KIT_PAPER_MM,
  type KitPaperId,
  pt,
  typeStyle,
} from './staff-kit-tokens.ts';

/** The Lobby card: half a Letter sheet, landscape. */
export const LOBBY_FACE = { w: 215.9, h: 139.7 } as const;
/** 0.35 in. */
export const BLOCK_ICON = 8.89;

export interface LobbyInput {
  meta: KitMeta;
  paper: KitPaperId;
  copies: number;
  /** The staffed hours, one line per run of days. */
  hours: string[];
  /** What a refused guest reads outside them; null when the Lobby has no text of its own. */
  outside: string | null;
}

type Block = {
  icon: string;
  title: string;
  draw: (p: Ctx, x: number, y: number, w: number) => number;
};
interface Ctx {
  page: KitPage;
  body: ReturnType<typeof typeStyle>;
  box: number;
  input: LobbyInput;
  outsideMax: number;
}

const lines = (c: Ctx, items: readonly string[], x: number, y: number, w: number) => {
  let h = 0;
  for (const t of items)
    h += drawLines(c.page, c.page.pen.wrap(t, w, c.body), x, y + h, c.body) + 0.8;
  return h;
};
const checks = (c: Ctx, items: readonly string[], x: number, y: number, w: number) => {
  let h = 0;
  for (const t of items) h += checkLine(c.page, t, x, y + h, w, c.body, c.box) + 0.8;
  return h;
};

const BLOCKS: Block[] = [
  {
    icon: 'kiosk',
    title: CARD_COPY.blocks.setOut,
    draw: (c, x, y, w) => checks(c, CARD_COPY.setOutChecks, x, y, w),
  },
  {
    icon: 'monitor',
    title: CARD_COPY.blocks.watch,
    draw: (c, x, y, w) => lines(c, [CARD_COPY.watch], x, y, w),
  },
  {
    icon: 'user-round-search',
    title: CARD_COPY.blocks.help,
    draw: (c, x, y, w) => lines(c, CARD_COPY.help, x, y, w),
  },
  {
    icon: 'square-pause',
    title: CARD_COPY.blocks.close,
    draw: (c, x, y, w) => lines(c, CARD_COPY.close, x, y, w),
  },
  {
    icon: 'clock',
    title: CARD_COPY.blocks.hours,
    draw: (c, x, y, w) => {
      const { hours, outside } = c.input;
      let h = lines(c, hours.length > 0 ? hours : [CARD_COPY.hoursNone], x, y, w);
      if (outside) {
        h += lines(c, [CARD_COPY.outside], x, y + h + 0.8, w) + 0.8;
        h +=
          drawLines(c.page, cutText(c.page, outside, w, c.body, c.outsideMax), x, y + h, c.body) +
          0.8;
      }
      return h;
    },
  },
  {
    icon: 'shield-user',
    title: CARD_COPY.blocks.manager,
    draw: (c, x, y, w) => {
      let h = 0;
      for (const l of [CARD_COPY.managerTonight, CARD_COPY.secondManager, CARD_COPY.reachBy])
        h += blankLine(c.page, l, x, y + h, w, { ...c.body, font: 'semibold' }) + pt(9);
      return h;
    },
  },
];

function face(
  pen: Pen,
  input: LobbyInput,
  size: KitMeta['size'],
  outsideMax = 3,
): { page: KitPage; bottom: number; limit: number } {
  const meta = { ...input.meta, size };
  const page = new KitPage(pen, LOBBY_FACE);
  const g: Grid = gridOfPage(LOBBY_FACE);
  let y = runningHead(page, g, meta);
  const title = typeStyle('heading', size);
  page.text(CARD_COPY.lobbyCard, g.x, y, title);
  y += pen.lineHeight(title) + pt(3);
  page.rect({ x: g.x, y, w: g.w, h: pt(1.5) }, { fill: meta.accent });
  y += pt(1.5) + pt(10);
  const ctx: Ctx = {
    page,
    body: typeStyle('caption', size),
    box: size === 'large' ? 3.2 : 2.8,
    input,
    outsideMax,
  };
  const head = typeStyle('action', size);
  const w = g.span(4);
  let bottom = y;
  for (const row of [0, 1]) {
    let rowBottom = y;
    for (const col of [0, 1, 2]) {
      const b = BLOCKS[row * 3 + col];
      if (!b) continue;
      const x = g.colX(col * 4);
      page.icon(b.icon, x, y, BLOCK_ICON, COLORS.ink);
      const hl = page.pen.wrap(b.title, w - BLOCK_ICON - 2.5, head, 2);
      drawLines(
        page,
        hl,
        x + BLOCK_ICON + 2.5,
        y + (BLOCK_ICON - hl.length * pen.lineHeight(head)) / 2,
        head,
      );
      const used = b.draw(ctx, x, y + BLOCK_ICON + 2.5, w);
      rowBottom = Math.max(rowBottom, y + BLOCK_ICON + 2.5 + used);
    }
    bottom = rowBottom;
    y = rowBottom + pt(12);
  }
  footer(page, g, meta, 1, 1);
  const foot = typeStyle('footer');
  return { page, bottom, limit: g.page.h - 12.7 - 2 * pen.lineHeight(foot) - pt(3) - pt(4) - 2 };
}

/** The face at the card's size, or at the standard size when the large one does not fit. */
export function layoutLobbyFace(pen: Pen, input: LobbyInput): KitPage {
  const first = face(pen, input, input.meta.size);
  if (first.bottom <= first.limit) return first.page;
  const std = input.meta.size === 'standard' ? first : face(pen, input, 'standard');
  if (std.bottom <= std.limit) return std.page;
  // Last resort: the unstaffed text gives up a line.
  return face(pen, input, 'standard', 2).page;
}

/** Two faces per sheet, centred on the paper with a dashed cut line between them. */
export function layoutLobbyCard(pen: Pen, input: LobbyInput): KitPage[] {
  const size = KIT_PAPER_MM[input.paper];
  const f = layoutLobbyFace(pen, input);
  const n = Math.max(1, input.copies);
  const x = (size.w - LOBBY_FACE.w) / 2;
  const y0 = (size.h - 2 * LOBBY_FACE.h) / 2;
  const sheets: KitPage[] = [];
  for (let i = 0; i < n; i += 2) {
    const page = new KitPage(pen, size);
    for (let j = 0; j < Math.min(2, n - i); j++)
      page.items.push(...offsetItems(f.items, x, y0 + j * LOBBY_FACE.h));
    // The cut line only where a second face shares the sheet.
    if (n - i > 1) {
      const cy = y0 + LOBBY_FACE.h;
      page.line(x, cy, x + LOBBY_FACE.w, cy, COLORS.rule, pt(0.5), [1.5, 1.2]);
    }
    sheets.push(page);
  }
  return sheets;
}

/** Renders the Lobby card as one PDF. */
export async function renderLobbyCard(
  assets: AssetSource,
  input: LobbyInput,
  opts: { greyscale: boolean },
): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const size = KIT_PAPER_MM[input.paper];
  const state = { lossy: false };
  const probe = await embedFonts(doc, assets, true);
  const scratch = doc.addPage([size.w * PT, size.h * PT]);
  const pages = layoutLobbyCard(new Pen(scratch, probe, opts.greyscale, state, size.h), input);
  doc.removePage(0);
  for (const p of pages) {
    const page = doc.addPage([size.w * PT, size.h * PT]);
    drawItems(new Pen(page, probe, opts.greyscale, state, size.h), p.items);
  }
  doc.setTitle(`${input.meta.orgName} ${CARD_COPY.lobbyCard}`);
  doc.setProducer('PassBook');
  const prefs = doc.catalog.getOrCreateViewerPreferences();
  prefs.setPrintScaling(PrintScaling.None);
  prefs.setPickTrayByPDFSize(true);
  prefs.setDuplex(Duplex.Simplex);
  return doc.save();
}
