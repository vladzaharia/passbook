import { PAPER_SPECS, type PaperSize } from '../../../passkit/template/paper-sizes.ts';
import { PERSONAS } from '../../../shared/staff-training/personas.ts';
import { COLORS } from './pdf-kit.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { paperSheet, passFace, phoneScreen } from './staff-kit-practice-art.ts';
import { fillExample, PACK_COPY } from './staff-kit-practice-copy.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import {
  codeAreaMm,
  codeDrawing,
  codeOuter,
  type Flow,
  putCode,
} from './staff-kit-practice-flow.ts';
import {
  CARD,
  cardAt,
  formLabel,
  labels,
  PHONE,
  personaChip,
  phoneRow,
  phonesOf,
} from './staff-kit-practice-forms-parts.ts';
import type { PracticeInput, PracticeTemplate } from './staff-kit-practice-input.ts';
import { disc } from './staff-kit-shapes.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/**
 * One template's forms page; returns where its content starts. With Paper, the phones fold just under
 * their codes and Card and Paper share the lower half; without, the phones stand whole and the card sits
 * beside its labels.
 */
export function formsPage(
  f: Flow,
  t: PracticeTemplate,
  input: PracticeInput,
  first: boolean,
): number {
  f.start(t.name, true, MEET_COPY.part.meet);
  personaChip(f);
  const start = f.y;
  const tabloid = f.g.page.w > 250;
  const k = tabloid ? 1 : 0.8;
  const code = input.codes.byTemplate[t.id];
  const phones = phonesOf(t);
  const wantsCard = t.forms.includes('card');
  const wantsPaper = t.forms.includes('paper');
  const note = (x: number, y: number, w: number) =>
    f.page.para(PACK_COPY.alreadyIn, x, y, w, typeStyle('action', f.meta.size));
  // Paper's loupe needs the height, so its first page puts the note under the card instead.
  if (first && !wantsPaper) f.y += note(f.g.x, f.y, f.g.w) + 4;
  const pw = PHONE.w * k;
  const gap = (f.g.w - 3 * pw) / 2;
  const xs = phones.map((_, i) => f.g.x + i * (pw + gap));
  const bottom = phones.length ? phoneRow(f, t, phones, xs, f.y, k, wantsPaper, code) : f.y;
  if (!wantsCard && !wantsPaper) return start;
  const left = wantsCard ? f.g.w * 0.55 : 0;
  // When the loupe and its labels cannot fit under the phones, Card and Paper take the next page.
  const over = wantsPaper && bottom + 5 + paperReach(f, t, code, f.g.w - left) > contentBottom(f.g);
  if (over) {
    f.start(t.name, true, MEET_COPY.part.meet);
    personaChip(f);
  } else if (phones.length > 0) {
    f.page.line(f.g.x, bottom + 1.5, f.g.x + f.g.w, bottom + 1.5, COLORS.hair, pt(0.75));
    f.y = bottom + 5;
  }
  const cardH = wantsCard
    ? cardAt(f, t, code, f.g.x, f.y, wantsPaper ? f.g.w * 0.5 : f.g.w, !wantsPaper)
    : 0;
  if (first && wantsPaper)
    note(f.g.x + (wantsCard ? 0 : f.g.w * 0.55), f.y + cardH + 6, f.g.w * (wantsCard ? 0.5 : 0.45));
  if (wantsPaper) paper(f, t, code, left, tabloid || over ? 0.5 : 0.3);
  return start;
}

/** The least height Paper needs: its sheet's header, the loupe hanging below it, then the labels. */
function paperReach(f: Flow, t: PracticeTemplate, code: string | undefined, w: number): number {
  const spec = PAPER_SPECS[(t.paperSize ?? 'letter') as PaperSize] ?? PAPER_SPECS.letter;
  const lh = labels(
    f,
    'paper',
    0,
    0,
    w,
    PACK_COPY.paperAt,
    code ? PACK_COPY.askThem.paper : '',
    false,
  );
  if (!code) return spec.heightMm * 0.15 + lh + 2;
  const r =
    codeOuter(codeDrawing(code), codeAreaMm(f.meta.size, f.g.page.w > 250)).outer * 0.72 + 3;
  const pill = f.page.pen.lineHeight(typeStyle('eyebrow', f.meta.size)) + 2.4;
  const header = 14 + f.page.pen.lineHeight(typeStyle('heading', f.meta.size));
  return header + 2 * r + 1.5 + Math.max(pill / 2, 9 - (1 - Math.SQRT1_2) * r) + lh + 2;
}

function paper(
  f: Flow,
  t: PracticeTemplate,
  code: string | undefined,
  left: number,
  want: number,
): void {
  const spec = PAPER_SPECS[(t.paperSize ?? 'letter') as PaperSize] ?? PAPER_SPECS.letter;
  const d = code ? codeDrawing(code) : null;
  const area = codeAreaMm(f.meta.size, f.g.page.w > 250);
  const x = f.g.x + left;
  const w0 = f.g.w - left;
  const probe = fillExample(PACK_COPY.paperAt, { paper: spec.label, n: '30' });
  const lh = labels(f, 'paper', x, 0, w0, probe, code ? PACK_COPY.askThem.paper : '', false);
  const room = { w: w0, h: contentBottom(f.g) - f.y - lh - 2 };
  const s = Math.max(0.15, Math.min(want, room.w / spec.widthMm, room.h / spec.heightMm));
  const w = spec.widthMm * s;
  const h = spec.heightMm * s;
  const sheet = { x, y: f.y, w, h };
  const { mark, header } = paperSheet(f.page, f, t.art, sheet, PERSONAS.p1.name ?? '');
  const below = d ? loupe(f, d, area, mark, sheet, header) : 0;
  const sc = fillExample(PACK_COPY.paperAt, { paper: spec.label, n: String(Math.round(s * 100)) });
  labels(f, 'paper', x, Math.max(f.y + h, below), w0, sc, code ? PACK_COPY.askThem.paper : '');
}

/**
 * The magnifier over the sheet's code: the code at actual size in a white lens, a handle and ACTUAL SIZE.
 * It sits below the sheet's header, so the holder's name stays in view. Returns its bottom.
 */
function loupe(
  f: Flow,
  d: NonNullable<ReturnType<typeof codeDrawing>>,
  area: number,
  mark: { x: number; y: number; w: number; h: number },
  sheet: { x: number; y: number; w: number; h: number },
  header: number,
): number {
  const { outer } = codeOuter(d, area);
  const r = outer * 0.72 + 3;
  const cx = Math.min(Math.max(mark.x + mark.w / 2, sheet.x + r - 6), sheet.x + sheet.w - r + 6);
  const cy = Math.max(header + r + 1.5, Math.min(mark.y + mark.h / 2, sheet.y + sheet.h - r - 4));
  const p = f.page;
  const hx = cx + r * Math.SQRT1_2;
  const hy = cy + r * Math.SQRT1_2;
  p.line(hx, hy, hx + 9, hy + 9, COLORS.ink, pt(7));
  p.line(hx + 0.6, hy + 0.6, hx + 8.4, hy + 8.4, COLORS.white, pt(4.5));
  disc(p, cx, cy, 2 * r, { fill: COLORS.white, stroke: COLORS.ink, w: pt(1.5) });
  putCode(p, d, cx - outer / 2, cy - outer / 2, area, f.meta.accent);
  const st = typeStyle('eyebrow', f.meta.size);
  const pw = p.pen.measure(PACK_COPY.actualSize.toUpperCase(), st) + 8;
  const phh = p.pen.lineHeight(st) + 2.4;
  const pill = { x: cx - pw / 2, y: cy + r - phh / 2, w: pw, h: phh };
  p.rect(pill, { fill: COLORS.white, stroke: COLORS.ink, w: pt(1), r: phh / 2 });
  p.text(PACK_COPY.actualSize, pill.x, pill.y + 1.2, st, 'center', pw);
  return Math.max(pill.y + pill.h, hy + 9);
}

/** Compact forms for a long pack: two templates a page, Wallet and Card only. */
export function compactForms(f: Flow, input: PracticeInput): void {
  const cap = typeStyle('caption', f.meta.size);
  const half = (contentBottom(f.g) - 40) / 2;
  input.templates.forEach((t, i) => {
    if (i % 2 === 0) {
      f.start(PACK_COPY.forms, true, MEET_COPY.part.meet);
      if (i === 0)
        f.y +=
          f.page.para(PACK_COPY.alreadyIn, f.g.x, f.y, f.g.w, typeStyle('body', f.meta.size), 2) +
          3;
    }
    const top = f.y + (i % 2) * half;
    const code = input.codes.byTemplate[t.id];
    f.page.text(t.name, f.g.x, top, typeStyle('action', f.meta.size));
    const y = top + 7;
    const pw = PHONE.w * (f.g.page.w > 250 ? 1 : 0.8);
    const ph = Math.min(half - 18, PHONE.h * 0.5);
    if (t.forms.includes('wallet')) {
      phoneScreen(f, 'wallet', t.art, { x: f.g.x, y, w: pw, h: ph }, code);
      f.page.text(formLabel('wallet'), f.g.x, y + ph + 1, cap);
    }
    if (t.forms.includes('card')) {
      const cx = f.g.x + pw + 12;
      passFace(f, t.art, { x: cx, y, w: CARD.w, h: CARD.h }, code, true);
      f.page.text(PACK_COPY.actualSize, cx, y + CARD.h + 1, cap);
    }
  });
}
