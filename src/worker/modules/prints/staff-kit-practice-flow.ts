import { toSvg } from '../../../shared/pass-view/barcode-svg.ts';
import { drawPaperCode, type PaperDrawing } from '../../../web/paper/drawing.ts';
import { ConflictError } from '../../platform/errors.ts';
import { COLORS } from './pdf-kit.ts';
import {
  contentBottom,
  footer,
  type KitMeta,
  pageTitle,
  runningHead,
} from './staff-kit-furniture.ts';
import type { KitPage } from './staff-kit-model.ts';
import { PACK_COPY } from './staff-kit-practice-copy.ts';
import { type Grid, pt, typeStyle } from './staff-kit-tokens.ts';

/** Minimum clear space between two codes, edge to edge: 0.75 in. */
export const CODE_CLEAR = 19.05;
/** Quiet zone: at least 0.15 in. */
const QUIET_MIN = 3.81;
/** Code area by size: 1.0 in standard, 1.2 in large, 1.5 in on Tabloid. */
export const codeAreaMm = (size: KitMeta['size'], tabloid: boolean): number =>
  tabloid ? 38.1 : size === 'large' ? 30.48 : 25.4;

export function codeDrawing(text: string): PaperDrawing {
  const d = drawPaperCode(toSvg, 'qr', text);
  if (!d) throw new ConflictError('A practice code could not be drawn.');
  return d;
}

export interface Section {
  name: string;
  pages: KitPage[];
  titles: { text: string }[];
}

/** Pages of a pack, built one section at a time. Page content is top-aligned; a page starts when the next block does not fit. */
export class Flow {
  readonly pages: KitPage[] = [];
  readonly sections: Section[] = [];
  page!: KitPage;
  y = 0;
  /** The side of the next single code: codes alternate, so vertical neighbours sit diagonally. */
  side: 'L' | 'R' = 'L';
  private last: Record<'L' | 'R', number> = { L: -1e9, R: -1e9 };
  private section: Section | null = null;
  readonly g: Grid;
  readonly meta: KitMeta;
  readonly blank: () => KitPage;
  constructor(g: Grid, meta: KitMeta, blank: () => KitPage) {
    this.g = g;
    this.meta = meta;
    this.blank = blank;
  }

  /** A new page for `name`; the title repeats with "n/m" when the section runs over. */
  start(name: string, repeat = true): void {
    if (!repeat && this.section?.name === name) return;
    this.section = this.section?.name === name ? this.section : { name, pages: [], titles: [] };
    if (!this.sections.includes(this.section)) this.sections.push(this.section);
    this.page = this.blank();
    this.pages.push(this.page);
    this.last = { L: -1e9, R: -1e9 };
    const y = this.furniture();
    const title = { text: name };
    const before = this.page.items.length;
    this.y = pageTitle(this.page, this.g, this.meta, y, name);
    const item = this.page.items[before];
    if (item && item.k === 'text') this.section.titles.push(item);
    else this.section.titles.push(title);
    this.section.pages.push(this.page);
  }

  /** The Test band and the running head; returns where the content starts. */
  private furniture(): number {
    const band = typeStyle('caption');
    this.page.rect({ x: this.g.x, y: 4, w: this.g.w, h: 5 }, { fill: '#e2e8f0' });
    this.page.text(
      PACK_COPY.testBand,
      this.g.x,
      4 + (5 - this.page.pen.lineHeight(band)) / 2,
      band,
      'center',
      this.g.w,
    );
    return runningHead(this.page, this.g, this.meta);
  }

  /** The cover page, first in the pack, filled in at the end. Returns its content top. */
  reserveCover(): { page: KitPage; y: number } {
    this.page = this.blank();
    this.pages.push(this.page);
    return { page: this.page, y: this.furniture() };
  }

  /** A fresh page of the current section. */
  next(): void {
    if (this.section) this.start(this.section.name);
  }

  need(h: number): void {
    if (this.y + h > contentBottom(this.g)) this.next();
  }

  /** Where a code on `side` may start at or below `y`: 0.75 in clear of the last one on that side. */
  codeY(side: 'L' | 'R', y: number): number {
    return Math.max(y, this.last[side] + CODE_CLEAR);
  }

  noteCode(side: 'L' | 'R', bottom: number): void {
    this.last[side] = bottom;
  }

  /** Writes "Title · n/m" on every page of a section that runs over, and the footers. */
  finish(): void {
    for (const s of this.sections)
      if (s.pages.length > 1)
        s.titles.forEach((t, i) => {
          t.text = `${s.name} · ${i + 1}/${s.pages.length}`;
        });
    this.pages.forEach((p, i) => {
      footer(p, this.g, this.meta, i + 1, this.pages.length, PACK_COPY.footer);
    });
  }
}

/** The outer size of a code box: the symbol at `area` mm, its quiet zone widened to 0.15 in. */
export function codeOuter(
  drawing: PaperDrawing,
  area: number,
): { inner: number; pad: number; outer: number } {
  const inner = (area * drawing.whole) / drawing.symbol;
  const pad = Math.max(0, QUIET_MIN - (inner - area) / 2);
  return { inner, pad, outer: inner + 2 * pad };
}

/** Draws a code with its quiet zone widened to 0.15 in and its CODE brackets; returns the outer box. */
export function putCode(
  page: KitPage,
  drawing: PaperDrawing,
  x: number,
  y: number,
  area: number,
): { x: number; y: number; w: number; h: number } {
  const { inner, pad, outer } = codeOuter(drawing, area);
  page.rect({ x, y, w: outer, h: outer }, { fill: '#FFFFFF' });
  page.code(drawing, { x: x + pad, y: y + pad, w: inner, h: inner });
  const o = 0.08 * 25.4;
  const arm = Math.min(5, outer / 4);
  for (const [cx, cy, dx, dy] of [
    [x - o, y - o, 1, 1],
    [x + outer + o, y - o, -1, 1],
    [x - o, y + outer + o, 1, -1],
    [x + outer + o, y + outer + o, -1, -1],
  ] as const) {
    page.line(cx, cy, cx + dx * arm, cy, COLORS.ink, pt(0.75));
    page.line(cx, cy, cx, cy + dy * arm, COLORS.ink, pt(0.75));
  }
  return { x, y, w: outer, h: outer };
}
