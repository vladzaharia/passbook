import type { BrandMark } from '../../../shared/contracts/orgs.ts';
import type { KitCover, KitSize } from '../../../shared/contracts/scan-practice.ts';
import type { Pen } from './pdf-kit.ts';
import { COLORS, type TextStyle } from './pdf-style.ts';
import { fill, KIT_PRINT_COPY } from './staff-kit-copy.ts';
import { type KitImage, logoTile } from './staff-kit-image.ts';
import type { KitPage } from './staff-kit-model.ts';
import { type Grid, MARGIN, pt, typeStyle, WHITE } from './staff-kit-tokens.ts';

/** What the page furniture says about this print. */
export interface KitMeta {
  orgName: string;
  accent: string;
  mark: BrandMark;
  sessionName: string;
  /** Dates and times already in the org's zone. */
  printed: string;
  today: string;
  hoursToday: string | null;
  edition: string;
  size: KitSize;
  cover: KitCover;
  /** Template art colours for the motif strip; empty for Motif None. */
  motif: readonly string[];
  eyebrow: string;
  /** The org's logo; null or absent draws the accent initial square. */
  logo?: KitImage | null;
}

export const DEFAULT_ACCENT = '#334155';

/** Black or white, whichever reads on `hex`. */
export function readableOn(hex: string): string {
  const h = /^#[0-9a-f]{6}$/i.test(hex) ? hex : DEFAULT_ACCENT;
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? COLORS.ink : WHITE;
}

const hex = (c: string | null | undefined) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : DEFAULT_ACCENT);
export const accentOf = hex;

/**
 * One line of `text` within `w`: shrunk in half points down to `minSize`, then cut at a word with an
 * ellipsis. A single word that is still too wide is cut at a character, with the ellipsis.
 */
export function fitLine(
  pen: Pen,
  text: string,
  w: number,
  st: TextStyle,
  minSize: number,
): { text: string; st: TextStyle } {
  const floor = Math.min(minSize, st.size);
  for (let size = st.size; size > floor + 1e-6; size -= pt(0.5)) {
    const s = { ...st, size };
    if (pen.measure(text, s) <= w) return { text, st: s };
  }
  const s = { ...st, size: floor };
  if (pen.measure(text, s) <= w) return { text, st: s };
  const words = text.split(/\s+/).filter(Boolean);
  for (let n = words.length - 1; n > 0; n--) {
    const cut = `${words.slice(0, n).join(' ')}…`;
    if (pen.measure(cut, s) <= w) return { text: cut, st: s };
  }
  return { text: pen.wrap(text, w, s, 1)[0] ?? '', st: s };
}

/** The running head: the org's initial in an accent square, the org name, the session at the right. */
export function runningHead(page: KitPage, g: Grid, m: KitMeta): number {
  const s = pt(18);
  const y = g.y;
  logoTile(page, { x: g.x, y, w: s, h: s }, m, readableOn(m.accent), m.size);
  const name = typeStyle('action', 'standard');
  const nameStyle = { ...name, size: pt(9), lh: 1.2 };
  const fitted = fitLine(page.pen, m.orgName, g.w / 2 - s - pt(6), nameStyle, pt(7));
  page.text(fitted.text, g.x + s + pt(6), y + (s - page.pen.lineHeight(fitted.st)) / 2, fitted.st);
  const right = { ...typeStyle('caption'), size: pt(9), lh: 1.2 };
  const sess = page.pen.wrap(m.sessionName, g.w / 2, right, 1)[0] ?? '';
  page.text(
    sess,
    g.x + g.w - g.w / 2,
    y + (s - page.pen.lineHeight(right)) / 2,
    right,
    'right',
    g.w / 2,
  );
  return y + s + pt(10);
}

function fitTitle(page: KitPage, text: string, w: number, color: string): TextStyle {
  for (const px of [44, 36, 30, 24]) {
    const st = typeStyle('display');
    const sized = { ...st, size: pt(px), lh: 1.05, color };
    if (page.pen.measure(text, sized) <= w) return sized;
  }
  return { ...typeStyle('display'), size: pt(24), lh: 1.05, color };
}

/** Page 1's cover: panel, band or rule, with the eyebrow, the session as the title and today's date and hours. Returns the next y. */
export function cover(page: KitPage, g: Grid, m: KitMeta, y: number): number {
  const panel = m.cover === 'panel';
  const pad = panel ? pt(12) : 0;
  const ink = panel ? readableOn(m.accent) : COLORS.ink;
  const eye = { ...typeStyle('eyebrow'), size: pt(9), color: ink, lh: 1.3 };
  const when = typeStyle('body', m.size, ink);
  const meta = [m.today, m.hoursToday].filter((v): v is string => Boolean(v));
  const metaW = Math.max(0, ...meta.map((t) => page.pen.measure(t, { ...when, font: 'semibold' })));
  const title = fitTitle(page, m.sessionName, g.w - 2 * pad - metaW - pt(12), ink);
  const titleText = page.pen.wrap(m.sessionName, g.w - 2 * pad - metaW - pt(12), title, 1)[0] ?? '';
  const inner = page.pen.lineHeight(eye) + page.pen.lineHeight(title);
  const h = inner + 2 * pad;
  if (panel) page.rect({ x: g.x, y, w: g.w, h }, { fill: m.accent, r: pt(6) });
  if (m.cover === 'band') page.rect({ x: 0, y: 0, w: g.page.w, h: pt(10) }, { fill: m.accent });
  page.text(m.eyebrow, g.x + pad, y + pad, eye);
  page.text(titleText, g.x + pad, y + pad + page.pen.lineHeight(eye), title);
  const rx = g.x + g.w - pad;
  const base = y + pad + inner;
  meta.reverse().forEach((t, i) => {
    const st = { ...when, font: i === meta.length - 1 ? ('semibold' as const) : when.font };
    page.text(t, rx - metaW, base - (i + 1) * page.pen.lineHeight(st) - pt(2), st, 'right', metaW);
  });
  let end = y + h;
  if (m.cover === 'rule') {
    page.rect({ x: g.x, y: end + pt(4), w: g.w, h: pt(1.5) }, { fill: m.accent });
    end += pt(5.5);
  }
  return motifStrip(page, g, m.motif, end) + pt(14);
}

/** The accepted templates' own colours as one strip under the cover. */
function motifStrip(page: KitPage, g: Grid, colors: readonly string[], y: number): number {
  const shown = colors.slice(0, 6);
  if (shown.length === 0) return y;
  const w = g.w / shown.length;
  shown.forEach((fill, i) => {
    page.rect({ x: g.x + i * w, y: y + pt(4), w, h: pt(4) }, { fill });
  });
  return y + pt(8);
}

/** Page 2's title: "Door guide" with the accent rule. */
export function pageTitle(page: KitPage, g: Grid, m: KitMeta, y: number, text: string): number {
  const st = typeStyle('title', m.size);
  page.text(text, g.x, y, st);
  const ry = y + page.pen.lineHeight(st) + pt(3);
  page.rect({ x: g.x, y: ry, w: g.w, h: pt(1.5) }, { fill: m.accent });
  return ry + pt(1.5) + pt(14);
}

/** A section's eyebrow and its hairline. Returns the y of the content. */
export function section(page: KitPage, g: Grid, y: number, label: string, size: KitSize): number {
  const st = typeStyle('eyebrow', size);
  page.text(label, g.x, y, st);
  const ly = y + page.pen.lineHeight(st) + pt(2);
  page.line(g.x, ly, g.x + g.w, ly, COLORS.rule, pt(0.5));
  return ly + pt(7);
}

export const FOOT_RESERVE = pt(26);

/** The footer: session, printed time, edition and the reprint note at the left; the credit and the page count at the right. */
export function footer(
  page: KitPage,
  g: Grid,
  m: KitMeta,
  n: number,
  total: number,
  reprint: boolean | string = true,
): void {
  const st = typeStyle('footer');
  const lh = page.pen.lineHeight(st);
  const bottom = g.page.h - MARGIN;
  const top = bottom - 2 * lh - pt(3);
  page.line(g.x, top - pt(4), g.x + g.w, top - pt(4), COLORS.hair, pt(0.5));
  const leftW = g.w - pt(150);
  const l1 = `${m.sessionName} · ${KIT_PRINT_COPY.printed} ${m.printed}`;
  const l2 = `${KIT_PRINT_COPY.edition} ${m.edition}${reprint ? ` · ${typeof reprint === 'string' ? reprint : KIT_PRINT_COPY.reprint}` : ''}`;
  page.text(page.pen.wrap(l1, leftW, st, 1)[0] ?? '', g.x, top, st);
  page.text(page.pen.wrap(l2, leftW, st, 1)[0] ?? '', g.x, top + lh, st);
  const pageText = fill(fill(KIT_PRINT_COPY.page, n), total, 'm');
  page.text(pageText, g.x, top + lh, st, 'right', g.w);
  page.credit(m.mark, g.x + g.w, top + lh - pt(0.5), st.size, COLORS.ink);
}

/** The y below which page content must not go. */
export const contentBottom = (g: Grid): number => g.page.h - MARGIN - FOOT_RESERVE;
