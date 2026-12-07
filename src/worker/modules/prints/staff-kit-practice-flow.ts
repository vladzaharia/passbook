import { toSvg } from '../../../shared/pass-view/barcode-svg.ts';
import { drawPaperCode, type PaperDrawing } from '../../../web/paper/drawing.ts';
import { ConflictError } from '../../platform/errors.ts';
import { COLORS } from './pdf-kit.ts';
import { contentBottom, type KitMeta } from './staff-kit-furniture.ts';
import { guideFoot, guideHead, guideTitle, ruleColor, spikeCorners } from './staff-kit-guide.ts';
import type { KitPage } from './staff-kit-model.ts';
import { PACK_COPY } from './staff-kit-practice-copy.ts';
import { type Grid, pt, typeStyle } from './staff-kit-tokens.ts';

/**
 * Minimum clear space between two code symbols: 1.5 in. The door camera decodes the whole frame, so a
 * neighbour in frame can read first.
 */
export const CODE_CLEAR = 38.1;
/** At most this many codes across one row. */
export const CODES_PER_ROW = 3;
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
  private last: Record<'L' | 'R', number> = { L: -1e9, R: -1e9 };
  private section: Section | null = null;
  private eyebrow = '';
  readonly g: Grid;
  readonly meta: KitMeta;
  readonly blank: () => KitPage;
  /** The document title, from the org's `rehearsal.title` setting. */
  readonly title: string;
  constructor(g: Grid, meta: KitMeta, blank: () => KitPage, title: string = PACK_COPY.title) {
    this.g = g;
    this.meta = meta;
    this.blank = blank;
    this.title = title;
  }

  /** A new page for `name`; the title repeats with "n/m" when the section runs over. */
  start(name: string, repeat = true, eyebrow: string = PACK_COPY.eyebrow): void {
    if (!repeat && this.section?.name === name) return;
    this.section = this.section?.name === name ? this.section : { name, pages: [], titles: [] };
    if (!this.sections.includes(this.section)) this.sections.push(this.section);
    this.page = this.blank();
    this.pages.push(this.page);
    this.last = { L: -1e9, R: -1e9 };
    const y = this.furniture();
    const title = { text: name };
    const before = this.page.items.length;
    this.y = guideTitle(this.page, this.g, this.meta, y, name, eyebrow);
    this.eyebrow = eyebrow;
    const item = this.page.items[before];
    if (item && item.k === 'text') this.section.titles.push(item);
    else this.section.titles.push(title);
    this.section.pages.push(this.page);
  }

  /**
   * A new section that shares the page when its title and `minH` mm of content fit below a hairline;
   * otherwise it starts a page like `start`. Short sections run on through this.
   */
  join(name: string, eyebrow: string, minH: number): void {
    const titleH =
      this.page.pen.lineHeight(typeStyle('eyebrow')) +
      this.page.pen.lineHeight(typeStyle('title', this.meta.size));
    const gap = pt(26);
    if (!this.section || this.y + gap + titleH + pt(12) + minH > contentBottom(this.g)) {
      this.start(name, true, eyebrow);
      return;
    }
    this.section = { name, pages: [this.page], titles: [] };
    this.sections.push(this.section);
    const rule = this.y + gap / 2;
    this.page.line(this.g.x, rule, this.g.x + this.g.w, rule, COLORS.ink, pt(1));
    const before = this.page.items.length;
    this.y = guideTitle(this.page, this.g, this.meta, this.y + gap, name, eyebrow);
    this.eyebrow = eyebrow;
    const item = this.page.items[before];
    this.section.titles.push(item && item.k === 'text' ? item : { text: name });
  }

  /** The running head with the Test chip; returns where the content starts. */
  private furniture(): number {
    return guideHead(this.page, this.g, this.meta, PACK_COPY.testBand);
  }

  /** The cover page, first in the pack, filled in at the end. It draws its own head; returns the grid top. */
  reserveCover(): { page: KitPage; y: number } {
    this.page = this.blank();
    this.pages.push(this.page);
    return { page: this.page, y: this.g.y };
  }

  /** A fresh page of the current section. */
  next(): void {
    if (this.section) this.start(this.section.name, true, this.eyebrow);
  }

  /** The cursor of the page just started, to come back to with `at`. */
  mark(): { page: KitPage; y: number } {
    return { page: this.page, y: this.y };
  }

  /** Runs `draw` on an earlier page, from where `mark` left the cursor. */
  at(m: { page: KitPage; y: number }, draw: () => void): void {
    const keep = { page: this.page, y: this.y };
    this.page = m.page;
    this.y = m.y;
    draw();
    this.page = keep.page;
    this.y = keep.y;
  }

  /** Where content starts on a fresh page of the current section, without starting one. */
  freshTop(): number {
    const p = this.blank();
    const y = guideHead(p, this.g, this.meta, PACK_COPY.testBand);
    return guideTitle(p, this.g, this.meta, y, this.section?.name ?? '', this.eyebrow);
  }

  /** The height `draw` takes from the top of a page, drawn on a scratch page that is thrown away. */
  measure(draw: () => void): number {
    const keep = { page: this.page, y: this.y, last: { ...this.last }, n: this.pages.length };
    this.page = this.blank();
    this.y = 0;
    draw();
    const h = this.y;
    this.pages.length = keep.n;
    Object.assign(this, { page: keep.page, y: keep.y, last: keep.last });
    return h;
  }

  /** Items that only fill a page (trainer lines, the Buddy, sign-off); a page of these alone is empty. */
  readonly fillers = new WeakSet<object>();

  /** Runs `draw` and marks everything it adds as filler. */
  filler(draw: () => void): void {
    const from = new Map(this.pages.map((p) => [p, p.items.length]));
    draw();
    for (const p of this.pages)
      for (const it of p.items.slice(from.get(p) ?? 0)) this.fillers.add(it);
  }

  need(h: number): void {
    if (this.y + h > contentBottom(this.g)) this.next();
  }

  /** Where a code on `side` may start at or below `y`: 1.5 in clear of the last one on that side. */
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
      guideFoot(p, this.g, this.meta, i + 1, this.pages.length, this.title);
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

/** Draws a code with its quiet zone widened to 0.15 in and the four spike corners; no plate. Returns the outer box. */
export function putCode(
  page: KitPage,
  drawing: PaperDrawing,
  x: number,
  y: number,
  area: number,
  accent: string,
  plate = false,
): { x: number; y: number; w: number; h: number } {
  const { inner, pad, outer } = codeOuter(drawing, area);
  // Only a code on a template's own colours gets a plate; on the page it sits bare.
  if (plate) page.rect({ x, y, w: outer, h: outer }, { fill: '#FFFFFF' });
  page.code(drawing, { x: x + pad, y: y + pad, w: inner, h: inner });
  spikeCorners(page, { x, y, w: outer, h: outer }, ruleColor({ accent }));
  return { x, y, w: outer, h: outer };
}
