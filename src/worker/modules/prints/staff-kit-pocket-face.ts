import { COLORS } from './pdf-kit.ts';
import { CARD_COPY } from './staff-kit-cards-copy.ts';
import { KIT_PRINT_COPY } from './staff-kit-copy.ts';
import { fitLine, type KitMeta, readableOn } from './staff-kit-furniture.ts';
import type { KitPage } from './staff-kit-model.ts';
import {
  blankLine,
  type CardContent,
  type CardStock,
  checkLine,
  drawLines,
  FACE,
  fitItems,
  fitLines,
  INSET,
  initialSquare,
  SLOT,
  sized,
} from './staff-kit-pocket-ui.ts';
import { verdictShape } from './staff-kit-tag.ts';
import { pt } from './staff-kit-tokens.ts';

/** The live area of a face: nothing is drawn outside it, and a badge insert keeps its top clear. */
interface Geo {
  x: number;
  w: number;
  top: number;
  bottom: number;
  cr80: boolean;
}

const geo = (stock: CardStock): Geo => {
  const f = FACE[stock];
  const cr80 = stock === 'cr80';
  return {
    x: INSET,
    w: f.w - 2 * INSET,
    top: cr80 ? INSET : SLOT + 0.8,
    bottom: f.h - INSET,
    cr80,
  };
};

const rule = (page: KitPage, g: Geo, y: number, color: string, h: number) =>
  page.rect({ x: g.x, y, w: g.w, h }, { fill: color });

/** The org square, name and `Role · session` line, then the accent rule. Returns the y below it. */
function header(page: KitPage, g: Geo, meta: KitMeta, c: CardContent): number {
  const s = g.cr80 ? 6.6 : 7;
  initialSquare(page, meta, g.x, g.top, s, readableOn(meta.accent));
  const x = g.x + s + 2;
  const w = g.w - s - 2;
  const name = sized('semibold', 8.5, 1.15);
  const fitted = fitLine(page.pen, meta.orgName, w, name, pt(6.5));
  page.text(fitted.text, x, g.top, fitted.st);
  const eyebrow = sized('semibold', 7.5, 1.15, true);
  const line = fitLine(
    page.pen,
    `${CARD_COPY.role[c.role]} · ${meta.sessionName}`,
    w,
    eyebrow,
    pt(6),
  );
  page.text(line.text, x, g.top + page.pen.lineHeight(fitted.st) + 0.3, line.st);
  rule(page, g, g.top + s + 1.2, meta.accent, 0.5);
  return g.top + s + 1.2 + 0.5 + 1.8;
}

/** Four rule rows: the shape, the heading, the role's action, and for the Scanner what it reads as. */
function ruleRows(page: KitPage, g: Geo, c: CardContent, y0: number, y1: number) {
  const stride = (y1 - y0) / c.front.length;
  const shape = g.cr80 ? 7.7 : 9;
  const x = g.x + shape + 2.5;
  const w = g.w - shape - 2.5;
  const lh = g.cr80 ? 1.15 : 1.2;
  const head = sized('semibold', g.cr80 ? 8.5 : 9.5, lh);
  const act = sized('regular', g.cr80 ? 7.5 : 8, lh);
  const ex = sized('regular', 7.5, lh);
  for (const [i, r] of c.front.entries()) {
    const y = y0 + i * stride;
    verdictShape(page, r.rule.shape, r.rule.tone, g.x, y + 0.3, shape);
    const headH = page.pen.lineHeight(head);
    page.text(page.pen.wrap(r.head, w, head, 1)[0] ?? '', x, y, head);
    const room = stride - 1.2 - headH;
    let actLines = fitLines(page, r.action, w, act, 2, room);
    // A cut sentence misleads; keep the whole sentences that fit.
    if (actLines.some((l) => l.endsWith('\u2026'))) {
      const sentences = r.action.split(/(?<=\.)\s+/);
      while (sentences.length > 1) {
        sentences.pop();
        const tryLines = fitLines(page, sentences.join(' '), w, act, 2, room);
        if (!tryLines.some((l) => l.endsWith('\u2026'))) {
          actLines = tryLines;
          break;
        }
      }
    }
    const used = drawLines(page, actLines, x, y + headH, act);
    const exLines =
      r.examples.length > 0
        ? fitItems(page, r.examples, w, ex, Math.floor((room - used) / page.pen.lineHeight(ex)))
            .lines
        : [];
    drawLines(page, exLines, x, y + headH + used + 0.3, ex);
  }
}

/** The Lobby's front: what it says, and what the staff do about it. */
function lobbyRows(page: KitPage, g: Geo, c: CardContent, y0: number, y1: number) {
  const stride = (y1 - y0) / c.lobby.length;
  const say = sized('semibold', g.cr80 ? 8 : 9, 1.15);
  const doIt = sized('regular', g.cr80 ? 7.5 : 8, 1.15);
  for (const [i, r] of c.lobby.entries()) {
    const y = y0 + i * stride;
    if (i > 0) page.line(g.x, y - 0.6, g.x + g.w, y - 0.6, COLORS.hair, 0.15);
    const doH = page.pen.lineHeight(doIt);
    const sayLines = fitLines(page, r.say, g.w, say, 2, stride - 1.4 - doH);
    const used = drawLines(page, sayLines, g.x, y, say);
    drawLines(page, fitLines(page, r.do, g.w, doIt, 1), g.x, y + used, doIt);
  }
}

/** The front of a card. */
export function drawFront(page: KitPage, stock: CardStock, meta: KitMeta, c: CardContent) {
  const g = geo(stock);
  const y0 = header(page, g, meta, c);
  if (c.role === 'kiosk') {
    const label = sized('semibold', 7.5, 1.15, true);
    if (!g.cr80) page.text(CARD_COPY.lobbySays, g.x, y0, label);
    const top = g.cr80 ? y0 : y0 + page.pen.lineHeight(label) + 1.4;
    lobbyRows(page, g, c, top, g.bottom);
    return;
  }
  // A badge insert carries the role's foot line; the CR80 has no room for it.
  let bottom = g.bottom;
  if (!g.cr80 && c.foot) {
    const st = sized('semibold', 8, 1.15);
    const fy = g.bottom - page.pen.lineHeight(st) - 0.4;
    page.line(g.x, fy - 1.6, g.x + g.w, fy - 1.6, COLORS.hair, 0.15);
    page.icon(
      c.role === 'manager' ? 'lock' : 'undo-2',
      g.x,
      fy,
      page.pen.lineHeight(st),
      COLORS.ink,
    );
    page.text(page.pen.wrap(c.foot, g.w - 6, st, 1)[0] ?? '', g.x + 5.8, fy, st);
    bottom = fy - 2.6;
  }
  ruleRows(page, g, c, y0, bottom);
}

const rowTitle = sized('semibold', 8, 1.2);
const rowBody = sized('regular', 7.5, 1.2);

/** Height of a back row with its body at `max` lines. */
function rowHeight(page: KitPage, g: Geo, c: CardContent, i: number, iconS: number, max: number) {
  const row = c.back[i];
  if (!row) return 0;
  const w = g.w - iconS - 1.8;
  const lines = row.body ? page.pen.wrap(row.body, w, rowBody, max).length : 0;
  const checks = (row.checks?.length ?? 0) * (page.pen.lineHeight(rowBody) + 0.3);
  return page.pen.lineHeight(rowTitle) + lines * page.pen.lineHeight(rowBody) + checks;
}

/** The back rows from `y0`; each body takes two lines if the room allows, else one. */
function backRows(page: KitPage, g: Geo, c: CardContent, y0: number, y1: number) {
  const iconS = g.cr80 ? 4 : 5;
  const gap = 0.9;
  const total = (max: number) =>
    c.back.reduce((t, _, i) => t + rowHeight(page, g, c, i, iconS, max) + gap, 0);
  const max = total(2) <= y1 - y0 ? 2 : 1;
  const x = g.x + iconS + 1.8;
  const w = g.w - iconS - 1.8;
  let y = y0;
  for (const [i, row] of c.back.entries()) {
    page.icon(row.icon, g.x, y + 0.1, iconS, COLORS.ink);
    page.text(page.pen.wrap(row.title, w, rowTitle, 1)[0] ?? '', x, y, rowTitle);
    let by = y + page.pen.lineHeight(rowTitle);
    if (row.body) by += drawLines(page, page.pen.wrap(row.body, w, rowBody, max), x, by, rowBody);
    for (const check of row.checks ?? [])
      by += checkLine(page, check, x, by, w, rowBody, 2.2) + 0.3;
    y = Math.max(y + rowHeight(page, g, c, i, iconS, max), by - 0.3) + gap;
  }
}

/** The manager lines to write on, and the caption under them. Returns the y where the block starts. */
function managerBlock(page: KitPage, g: Geo, meta: KitMeta, c: CardContent): number {
  const st = sized('semibold', 7.5, 1.2);
  const cap = sized('regular', 7.5, 1.2);
  const capY = g.bottom - page.pen.lineHeight(cap);
  const caption = `${KIT_PRINT_COPY.printed} ${meta.printed} · ${KIT_PRINT_COPY.edition} ${meta.edition}`;
  page.text(page.pen.wrap(caption, g.w, cap, 1)[0] ?? '', g.x, capY, cap);
  const lh = page.pen.lineHeight(st);
  const second = c.role === 'manager';
  const pitch = g.cr80 ? lh + 0.9 : lh + 2;
  const lines = g.cr80 ? (second ? 2 : 1) : second ? 3 : 2;
  const top = capY - 1.8 - lines * pitch + (pitch - lh);
  const labels = g.cr80
    ? [
        [CARD_COPY.managerTonight, CARD_COPY.reachBy],
        ...(second ? [[CARD_COPY.secondManager]] : []),
      ]
    : [
        [CARD_COPY.managerTonight],
        ...(second ? [[CARD_COPY.secondManager]] : []),
        [CARD_COPY.reachBy],
      ];
  const ix = g.cr80 ? 0 : 5.5;
  if (!g.cr80) page.icon('shield-user', g.x, top - 0.4, 4.2, COLORS.ink);
  for (const [i, row] of labels.entries()) {
    const colW = (g.w - ix) / row.length;
    for (const [j, label] of row.entries()) {
      const x = g.x + ix + j * colW;
      blankLine(page, label, x, top + i * pitch, colW - (j < row.length - 1 ? 2 : 0), st);
    }
  }
  return top - 1.5;
}

/** The back of a card: the rows for when it comes up, the manager lines and the caption. */
export function drawBack(page: KitPage, stock: CardStock, meta: KitMeta, c: CardContent) {
  const g = geo(stock);
  let y0 = g.top;
  if (!g.cr80) {
    const st = sized('semibold', 7.5, 1.15, true);
    page.text(CARD_COPY.backEyebrow, g.x, y0, st);
    y0 += page.pen.lineHeight(st) + 1.4;
  }
  const bottom = managerBlock(page, g, meta, c);
  backRows(page, g, c, y0, bottom);
}
