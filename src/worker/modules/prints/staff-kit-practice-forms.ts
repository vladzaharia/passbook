import { PAPER_SPECS, type PaperSize } from '../../../passkit/template/paper-sizes.ts';
import { COLORS } from './pdf-kit.ts';
import { KIT_PRINT_COPY } from './staff-kit-copy.ts';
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
import type { PracticeInput, PracticeTemplate } from './staff-kit-practice-input.ts';
import { disc } from './staff-kit-shapes.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

const PHONE = { w: 71.5, h: 147 };
const CARD = { w: 85.6, h: 54 };
const LABEL: Record<string, { label: string; icon: string }> = Object.fromEntries([
  ...KIT_PRINT_COPY.forms.map((x) => [x.id, x]),
  ['email', KIT_PRINT_COPY.emailForm],
]);

/** The form's pictogram and name; returns its height. */
function head(f: Flow, id: string, x: number, y: number, w: number, draw = true): number {
  const st = typeStyle('heading', f.meta.size);
  const l = LABEL[id];
  if (!l) return 0;
  const name = MEET_COPY.accepted.forms[id as keyof typeof MEET_COPY.accepted.forms] ?? l.label;
  if (draw) {
    f.page.icon(l.icon, x, y + 0.3, 5.5, COLORS.ink);
    f.page.text(name, x + 8, y, st, 'left', w - 8);
  }
  return f.page.pen.lineHeight(st) + 1.5;
}

/** The scale under the name, as an eyebrow ("SHOWN AT 80%"); returns its height. */
function scale(f: Flow, text: string, x: number, y: number, draw = true): number {
  const st = { ...typeStyle('eyebrow', f.meta.size), color: COLORS.muted };
  if (draw) f.page.text(text, x, y, st);
  return f.page.pen.lineHeight(st) + 2.5;
}

/** "ASK THEM TO" and what to ask, on one line; returns its height (0 when there is none). */
function ask(f: Flow, text: string, x: number, y: number, w: number, draw = true): number {
  if (!text) return 0;
  const lab = { ...typeStyle('eyebrow', f.meta.size), color: COLORS.muted };
  const st = typeStyle('action', f.meta.size);
  const lw = f.page.pen.measure(PACK_COPY.askThemLabel.toUpperCase(), lab) + 4;
  const dy = (f.page.pen.lineHeight(st) - f.page.pen.lineHeight(lab)) / 2 + 0.3;
  if (draw) f.page.text(PACK_COPY.askThemLabel, x, y + dy, lab);
  const h = draw
    ? f.page.para(text, x + lw, y, w - lw, st)
    : f.page.pen.paraHeight(text, w - lw, st);
  return h + 1;
}

/** One template's forms page: phones cropped at the fold, then Card at actual size and Paper under a loupe. */
export function formsPage(
  f: Flow,
  t: PracticeTemplate,
  input: PracticeInput,
  first: boolean,
): void {
  f.start(t.name, true, MEET_COPY.part.meet);
  const tabloid = f.g.page.w > 250;
  const k = tabloid ? 1 : 0.8;
  const code = input.codes.byTemplate[t.id];
  if (first)
    f.y +=
      f.page.para(PACK_COPY.alreadyIn, f.g.x, f.y, f.g.w, typeStyle('action', f.meta.size)) + 4;
  const phones: ('wallet' | 'email' | 'page')[] = [
    ...(t.forms.includes('wallet') ? (['wallet'] as const) : []),
    ...(t.forms.includes('wallet') || t.forms.includes('page') ? (['email'] as const) : []),
    ...(t.forms.includes('page') ? (['page'] as const) : []),
  ];
  const wantsCard = t.forms.includes('card');
  const wantsPaper = t.forms.includes('paper');
  const lower = wantsCard || wantsPaper;
  const pw = PHONE.w * k;
  const ph = PHONE.h * k;
  const crop = lower ? Math.min(ph, pw * 1.55) : ph;
  const gap = phones.length > 1 ? (f.g.w - phones.length * pw) / (phones.length - 1) : 0;
  const shown = fillExample(PACK_COPY.shownAt, { n: String(Math.round(k * 100)) });
  const top = f.y;
  phones.forEach((id, i) => {
    const x = f.g.x + i * (pw + gap);
    phoneScreen(
      f,
      id,
      t.art,
      { x, y: top, w: pw, h: ph },
      id === 'email' ? undefined : code,
      PACK_COPY.phoneTime,
    );
  });
  if (crop < ph)
    f.page.rect(
      { x: f.g.x - 1, y: top + crop, w: f.g.w + 2, h: ph - crop + 1 },
      { fill: COLORS.white },
    );
  let bottom = top;
  phones.forEach((id, i) => {
    const x = f.g.x + i * (pw + gap);
    let y = top + crop + 3;
    y += head(f, id, x, y, pw + gap);
    y += scale(f, shown, x, y);
    y += ask(f, id === 'email' ? PACK_COPY.askThem.email : '', x, y, f.g.x + f.g.w - x);
    bottom = Math.max(bottom, y);
  });
  if (!lower) return;
  if (phones.length > 0) {
    f.page.line(f.g.x, bottom + 2, f.g.x + f.g.w, bottom + 2, COLORS.hair, pt(0.75));
    f.y = bottom + 7;
  }
  if (wantsCard) card(f, t, code);
  if (wantsPaper) paper(f, t, code, wantsCard ? f.g.w * 0.55 : 0, tabloid ? 0.5 : 0.3);
}

/** The labels under a lower form: name, scale and ask; returns their height. */
function labels(
  f: Flow,
  id: string,
  x: number,
  y: number,
  w: number,
  sc: string,
  text: string,
  draw = true,
): number {
  let h = 3 + head(f, id, x, y + 3, w, draw);
  h += scale(f, sc, x, y + h, draw);
  return h + ask(f, text, x, y + h, w, draw);
}

function card(f: Flow, t: PracticeTemplate, code: string | undefined): void {
  passFace(f, t.art, { x: f.g.x, y: f.y, w: CARD.w, h: CARD.h }, code, true);
  labels(
    f,
    'card',
    f.g.x,
    f.y + CARD.h,
    f.g.w * 0.5,
    PACK_COPY.actualSize,
    code ? PACK_COPY.askThem.card : '',
  );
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
  const mark = paperSheet(f.page, f, t.art, { x, y: f.y, w, h });
  if (d) loupe(f, d, area, mark, { x, y: f.y, w, h });
  const sc = fillExample(PACK_COPY.paperAt, { paper: spec.label, n: String(Math.round(s * 100)) });
  labels(f, 'paper', x, f.y + h, w0, sc, code ? PACK_COPY.askThem.paper : '');
}

/** The magnifier over the sheet's code: the code at actual size in a white lens, a handle and ACTUAL SIZE. */
function loupe(
  f: Flow,
  d: NonNullable<ReturnType<typeof codeDrawing>>,
  area: number,
  mark: { x: number; y: number; w: number; h: number },
  sheet: { x: number; y: number; w: number; h: number },
): void {
  const { outer } = codeOuter(d, area);
  const r = outer * 0.72 + 3;
  const cx = Math.min(Math.max(mark.x + mark.w / 2, sheet.x + r - 6), sheet.x + sheet.w - r + 6);
  const cy = Math.max(sheet.y + r * 0.8, Math.min(mark.y + mark.h / 2, sheet.y + sheet.h - r - 4));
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
}

/** Compact forms for a long pack: two templates a page, Wallet and Card only. */
export function compactForms(f: Flow, input: PracticeInput): void {
  const cap = typeStyle('caption', f.meta.size);
  const half = (contentBottom(f.g) - 40) / 2;
  input.templates.forEach((t, i) => {
    if (i % 2 === 0) {
      f.start(PACK_COPY.forms);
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
      f.page.text(LABEL.wallet?.label ?? '', f.g.x, y + ph + 1, cap);
    }
    if (t.forms.includes('card')) {
      const cx = f.g.x + pw + 12;
      passFace(f, t.art, { x: cx, y, w: CARD.w, h: CARD.h }, code, true);
      f.page.text(PACK_COPY.actualSize, cx, y + CARD.h + 1, cap);
    }
  });
}
