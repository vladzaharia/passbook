/** The photo-led card in the PDF: badge, credential and ID. Same boxes as the page (badge-layout.ts). */
import { codePerRowIn } from '../../../shared/print-code-layout.ts';
import { BACK_TEXT, backText, FOOT_TEXT } from '../../../web/paper/badge-back.ts';
import { badgeFront, badgeLayout } from '../../../web/paper/badge-layout.ts';
import { footMeta } from '../../../web/paper/ticket-text.ts';
import {
  codeMark,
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
  const p: TextStyle = { size: BACK_TEXT, font: 'regular', color: COLORS.ink, lh: 1.3 };
  const { sentence, help: helpLines, meta, mark } = backText(c, footMeta(c, s.issued), s.mark, L);
  const foot: TextStyle = { ...META, size: FOOT_TEXT };
  const lh = pen.lineHeight(foot);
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
  pen.text(meta, n.x, top + 1.2, foot);
  passbookLine(pen, mark, n.x + n.w, pen.baselineOf(foot, top + 1.2), FOOT_TEXT, COLORS.ink);
  if (s.mode === 'test')
    watermark(
      pen,
      { w: spec.widthMm, h: spec.heightMm },
      { x: 0, y: 0, w: spec.widthMm, h: spec.heightMm },
    );
}
