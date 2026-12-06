import { setGraphicsState } from 'pdf-lib';
import { PAPER_SPECS, type PaperSpec } from '../../../passkit/template/paper.ts';
import type { BrandMark } from '../../../shared/contracts/orgs.ts';
import { type PassbookCredit, passbookCredit } from '../../../shared/copy/passbook-credit.ts';
import { PRINT_COPY, quadCodeRows } from '../../../shared/copy/print.ts';
import { codePerRowIn, MONO_ADVANCE, PRINT_CODE_GAP } from '../../../shared/print-code-layout.ts';
import { CREDIT_GAP } from '../../../web/paper/badge-back.ts';
import { codeLabel } from '../../../web/paper/ticket-parts.tsx';
import { footMeta } from '../../../web/paper/ticket-text.ts';
import { initialsOf } from '../../../web/paper/ticket-text-base.ts';
import { drawCode } from './pdf-code.ts';
import { drawMark, markWidth } from './pdf-draw-mark.ts';
import { luminosityState } from './pdf-gstate.ts';
import { type Box, COLORS, type Pen, type TextStyle } from './pdf-kit.ts';
import type { Sheet } from './pdf-sheet.ts';

/** The small uppercase label above a value (`.pp-lbl`). */
export const LBL: TextStyle = {
  size: 2.3283,
  font: 'medium',
  color: COLORS.muted,
  ls: 0.08,
  upper: true,
};
export const PASSBOOK: TextStyle = { size: 2.2578, font: 'regular', color: COLORS.muted, ls: 0.01 };

export const ART_POS = {
  artwork: [0.5, 0.3],
  background: [0.5, 0.3],
  thumbnail: [1, 0.5],
  strip: [1, 0.5],
} as const;

export const specOf = (s: Sheet): PaperSpec => PAPER_SPECS[s.design.size];

/** The org's logo on a plate in the pass colour (black in mono); its initial when there is no image. */
export function plate(
  pen: Pen,
  s: Sheet,
  at: { x: number; y: number },
  size: number,
  tint?: { color: string; opacity: number },
): void {
  const c = s.content;
  if (!c.logo) return;
  const mono = c.ink === 'mono';
  const box: Box = { x: at.x, y: at.y, w: size, h: size };
  if (tint && !mono) pen.fillBox(box, tint.color, 2, tint.opacity);
  else pen.fillBox(box, mono ? '#000000' : c.colors.bg, 2);
  const logo = s.images.logo;
  if (logo) {
    const inner = size * 0.78;
    const b = { x: at.x + (size - inner) / 2, y: at.y + (size - inner) / 2, w: inner, h: inner };
    // Mono: the logo's lightness over the black plate, no colour.
    if (mono) pen.save(() => pen.contain(logo, b), setGraphicsState(luminosityState(pen.page)));
    else pen.contain(logo, b);
    return;
  }
  const st: TextStyle = {
    size: size * 0.43,
    font: 'bold',
    color: mono ? '#FFFFFF' : c.colors.fg,
    lh: 1,
  };
  pen.text(
    c.brand.slice(0, 1).toUpperCase(),
    at.x,
    at.y + (size - st.size) / 2,
    st,
    'center',
    size,
  );
}

/** The label and the QuadCode as two groups (side by side or stacked), centred under `cx`, from `top`. Returns the height. */
export function typedCode(
  pen: Pen,
  s: Sheet,
  cx: number,
  top: number,
  codeSt: TextStyle,
  options: {
    maxWidth?: number;
    maxHeight?: number;
    align?: 'left' | 'center';
    label?: TextStyle;
  } = {},
): number {
  if (!s.quad) return 0;
  const label = codeLabel(s.content);
  const lbl = options.label ?? LBL;
  if (options.align === 'left') pen.text(label, cx, top, lbl);
  else pen.text(label, cx - 50, top, lbl, 'center', 100);
  let y = top + pen.lineHeight(lbl) + 0.8;
  const tracking = codeSt.ls ?? 0;
  const gap = PRINT_CODE_GAP * (MONO_ADVANCE + tracking) * codeSt.size;
  const widthOf = (g: string[]) =>
    g.reduce((n, t) => n + pen.measure(t, codeSt), 0) + gap * Math.max(0, g.length - 1);
  const perRow = codePerRowIn({
    size: codeSt.size,
    width: options.maxWidth,
    height: options.maxHeight,
    tracking,
  });
  const lines = quadCodeRows(s.quad, perRow).map((r) => r.split(' '));
  for (const r of lines) {
    let x = options.align === 'left' ? cx : cx - widthOf(r) / 2;
    for (const g of r) x += pen.text(g, x, y, codeSt) + gap;
    y += pen.lineHeight(codeSt);
  }
  return y - top;
}

/** The code, or the notice that it cannot be drawn. Returns the box it took. */
export function codeMark(
  pen: Pen,
  s: Sheet,
  centre: Box,
  spec: PaperSpec = specOf(s),
  radius = 0,
): Box {
  if (s.drawing) return drawCode(pen, s.drawing, spec, centre, radius);
  pen.text(
    PRINT_COPY.codeUnavailable,
    centre.x,
    centre.y + centre.h / 2 - 2,
    { size: 3.5, font: 'bold', color: COLORS.ink },
    'center',
    centre.w,
  );
  return centre;
}

const GAP = CREDIT_GAP;

/** Width of the credit at `size`: "Powered by", the mark and the name, or the mark alone. */
export function creditWidth(
  pen: Pen,
  credit: PassbookCredit,
  size: number,
  style: TextStyle,
): number {
  const st = { ...style, size };
  const words = [credit.text, credit.label ? credit.name : ''].filter(Boolean);
  const gaps = words.length * size * GAP;
  return markWidth(size) + gaps + words.reduce((n, w) => n + pen.measure(w, st), 0);
}

/** The PassBook credit for `mark`, right-aligned to `right`, on the text baseline `baseline`; nothing at `none`. Returns its width. */
export function passbookLine(
  pen: Pen,
  mark: BrandMark,
  right: number,
  baseline: number,
  size = PASSBOOK.size,
  color?: string,
): number {
  const credit = passbookCredit(mark);
  if (!credit) return 0;
  // A coloured strip passes its own ink: the grey of a white page would vanish on the band.
  const style = { ...PASSBOOK, size, ...(color ? { color } : {}) };
  const gap = size * GAP;
  let x = right;
  if (credit.label) {
    x -= pen.measure(credit.name, style);
    pen.text(credit.name, x, pen.topFor(style, baseline), style);
    x -= gap;
  }
  drawMark(pen, x, baseline, size, style.color);
  x -= markWidth(size);
  if (credit.text) {
    x -= gap + pen.measure(credit.text, style);
    pen.text(credit.text, x, pen.topFor(style, baseline), style);
  }
  return right - x;
}

export const META: TextStyle = { size: 2.3989, font: 'regular', color: COLORS.muted };

/** Footer row: the print number and issue time on the left, the PassBook credit on the right. */
export function footRow(
  pen: Pen,
  s: Sheet,
  x: number,
  w: number,
  top: number,
  extra = '',
  reserve = 0,
): void {
  const meta = [footMeta(s.content, s.issued), extra].filter(Boolean).join(' · ');
  const credit = passbookCredit(s.mark);
  const used = credit ? creditWidth(pen, credit, PASSBOOK.size, PASSBOOK) + 6 : 0;
  pen.text(pen.wrap(meta, w - used - reserve, META, 1)[0] ?? '', x, top, META);
  passbookLine(pen, s.mark, x + w, pen.baselineOf(META, top));
}

/** `text` cut at the character that fits `w`, with an ellipsis: what a `nowrap` ellipsis does on the page. */
export function ellipsize(pen: Pen, text: string, w: number, st: TextStyle): string {
  if (pen.measure(text, st) <= w) return text;
  // By code point, so an emoji or an astral letter is never cut in half.
  const chars = Array.from(text);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (pen.measure(`${chars.slice(0, mid).join('').trimEnd()}…`, st) <= w) lo = mid;
    else hi = mid - 1;
  }
  return `${chars.slice(0, lo).join('').trimEnd()}…`;
}

/**
 * The holder's photo in `box`, covering it from the upper middle (faces sit high); without one, the
 * holder's initials on the pass colour. Mirrors `Photo` in the page.
 */
export function photo(pen: Pen, s: Sheet, box: Box, radius = 2): void {
  const c = s.content;
  const mono = c.ink === 'mono';
  const pic = s.images.photo;
  if (pic) {
    pen.clipped(box, () => pen.cover(pic, box, 0.5, 0.22), radius);
    return;
  }
  const fg = mono ? COLORS.ink : c.colors.fg;
  pen.fillStrokeBox(box, mono ? COLORS.white : c.colors.bg, fg, 0.4, radius);
  const st: TextStyle = { size: box.h * 0.4, font: 'semibold', color: fg, lh: 1 };
  pen.text(
    initialsOf(c.holder ?? c.title),
    box.x,
    box.y + (box.h - st.size) / 2,
    st,
    'center',
    box.w,
  );
}
