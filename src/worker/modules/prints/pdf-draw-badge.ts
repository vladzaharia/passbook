/** The photo-led card in the PDF: badge, credential and ID. Same boxes as the page (badge-layout.ts). */
import { passbookCredit } from '../../../shared/copy/passbook-credit.ts';
import { PAPER_COPY } from '../../../shared/copy/print.ts';
import { codePerRowIn } from '../../../shared/print-code-layout.ts';
import { badgeFront, badgeLayout, metaOptions } from '../../../web/paper/badge-layout.ts';
import { footMeta } from '../../../web/paper/ticket-text.ts';
import {
  codeMark,
  creditWidth,
  ellipsize,
  LBL,
  META,
  passbookLine,
  photo,
  plate,
  specOf,
  typedCode,
} from './pdf-draw-parts.ts';
import { type Box, COLORS, type Pen, type TextStyle } from './pdf-kit.ts';
import type { Sheet } from './pdf-sheet.ts';
import { watermark } from './pdf-test-mark.ts';

export function drawBadgeFront(pen: Pen, s: Sheet): void {
  const c = s.content;
  const spec = specOf(s);
  const mono = c.ink === 'mono';
  const L = badgeLayout(spec.widthMm, spec.heightMm, c.kind === 'credential' ? 2 : 1);
  const f = badgeFront(c);
  const fg = mono ? COLORS.ink : c.colors.fg;
  if (!mono) pen.fillBox({ x: 0, y: 0, w: spec.widthMm, h: spec.heightMm }, c.colors.bg);
  plate(pen, s, L.plate, L.plate.w);
  const kicker: TextStyle = {
    size: 1.9,
    font: 'medium',
    color: mono ? COLORS.muted : c.colors.label,
    ls: 0.08,
    upper: true,
  };
  const head = pen.wrap(
    [c.kicker, c.brand].join(' · '),
    L.kicker.w,
    { ...kicker, upper: true },
    1,
  )[0];
  pen.text(head ?? '', L.kicker.x, L.kicker.y, kicker);
  photo(pen, s, L.photo, 2);
  const name: TextStyle = { size: L.name.size, font: 'semibold', color: fg, lh: 1.1 };
  pen.para(f.name, L.name.x, L.name.y, L.name.w, name, { maxLines: L.name.lines });
  if (f.role)
    pen.para(
      f.role,
      L.role.x,
      L.role.y,
      L.role.w,
      { size: 2.8, font: 'medium', color: fg },
      { maxLines: L.role.lines },
    );
  const detail: TextStyle = { size: 2.3, font: 'regular', color: fg, lh: 1.35 };
  let y = L.details.y;
  for (const d of f.details.slice(0, L.details.lines)) {
    pen.text(ellipsize(pen, d, L.details.w, detail), L.details.x, y, detail);
    y += pen.lineHeight(detail);
  }
}

export function drawBadgeBack(pen: Pen, s: Sheet): void {
  const c = s.content;
  const spec = specOf(s);
  const L = badgeLayout(spec.widthMm, spec.heightMm, c.kind === 'credential' ? 2 : 1);
  codeMark(pen, s, L.code as Box, spec, 1);
  const n = L.note;
  const centre = n.x + n.w / 2;
  const code: TextStyle = { size: 2.54, font: 'mono', color: COLORS.ink, ls: 0.03, lh: 1.3 };
  const label = { ...LBL, size: 1.7639 };
  const p: TextStyle = { size: 2.1167, font: 'regular', color: COLORS.ink, lh: 1.3 };
  const [, line] = PAPER_COPY.oneTicket(c.noun, c.once);
  // Contact items share a line when both fit; else the break falls at the separator.
  const items = c.help.slice(0, 2);
  const joined = items.join(' · ');
  const helpLines = !items.length
    ? []
    : pen.measure(joined, p) <= n.w
      ? [joined]
      : items.flatMap((i) => pen.wrap(i, n.w, p, 2)).slice(0, L.helpLines);
  const sentence = pen.wrap(line, n.w, p, L.portrait ? 4 : 3);
  // The issue line and the credit share one row. Where the whole credit does not fit, the credit is
  // the mark alone and the line shortens by rule: drop the time, then the year, then "Print N".
  const full = footMeta(c, s.issued);
  const credit = passbookCredit(s.mark);
  const whole = !credit || fitsOneRow(pen, full, credit, n.w);
  const mark = whole ? s.mark : 'small';
  const room =
    n.w -
    (whole || !credit
      ? 0
      : 2 + creditWidth(pen, { ...credit, text: '', label: false }, 1.905, META));
  const options = metaOptions(full);
  const meta = whole
    ? full
    : (options.find((m) => pen.measure(m, META) <= room) ?? (options.at(-1) as string));
  const lh = pen.lineHeight(META);
  const footH = 0.2 + 1 + lh;
  const rows = 8 / codePerRowIn({ size: code.size, width: n.w, tracking: code.ls ?? 0 });
  const typedH = pen.lineHeight(label) + 0.8 + rows * pen.lineHeight(code);
  const gap = 1.4;
  const paras = (sentence.length + helpLines.length) * pen.lineHeight(p);
  const stack = typedH + gap + paras + (helpLines.length ? gap : 0) + gap + footH;
  // The whole column, footer included, is centred in the note box (on the symbol, landscape).
  let y = n.y + Math.max(0, (n.h - stack) / 2);
  y +=
    typedCode(pen, s, L.portrait ? centre : n.x, y, code, {
      maxWidth: n.w,
      ...(L.portrait ? {} : { align: 'left' as const }),
      label,
    }) + gap;
  for (const t of [sentence, helpLines]) {
    for (const l of t) {
      pen.text(l, n.x, y, p);
      y += pen.lineHeight(p);
    }
    if (t === sentence && helpLines.length) y += gap;
  }
  const top = y + gap;
  pen.line(n.x, top, n.x + n.w, top, COLORS.hair, 0.2);
  pen.text(meta, n.x, top + 1.2, META);
  passbookLine(pen, mark, n.x + n.w, pen.baselineOf(META, top + 1.2), 1.905, COLORS.ink);
  if (s.mode === 'test')
    watermark(
      pen,
      { w: spec.widthMm, h: spec.heightMm },
      { x: 0, y: 0, w: spec.widthMm, h: spec.heightMm },
    );
}

/** Whether the print line and the whole credit fit one row `w` mm wide. */
const fitsOneRow = (
  pen: Pen,
  meta: string,
  credit: NonNullable<ReturnType<typeof passbookCredit>>,
  w: number,
) => pen.measure(meta, META) + 2 + creditWidth(pen, credit, 1.905, META) <= w;
