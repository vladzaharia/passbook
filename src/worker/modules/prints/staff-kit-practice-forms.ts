import { PAPER_SPECS, type PaperSize } from '../../../passkit/template/paper-sizes.ts';
import { COLORS } from './pdf-kit.ts';
import { KIT_PRINT_COPY } from './staff-kit-copy.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { paperSheet, passFace, phoneScreen } from './staff-kit-practice-art.ts';
import { fillExample, PACK_COPY } from './staff-kit-practice-copy.ts';
import {
  codeAreaMm,
  codeDrawing,
  codeOuter,
  type Flow,
  putCode,
} from './staff-kit-practice-flow.ts';
import type { PracticeInput, PracticeTemplate } from './staff-kit-practice-input.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

const PHONE = { w: 71.5, h: 147 };
const CARD = { w: 85.6, h: 54 };
const LABEL: Record<string, { label: string; icon: string }> = Object.fromEntries([
  ...KIT_PRINT_COPY.forms.map((x) => [x.id, x]),
  ['email', KIT_PRINT_COPY.emailForm],
]);

/** The form's pictogram and name; returns its height. */
function head(f: Flow, id: string, x: number, y: number, w: number, draw = true): number {
  const st = typeStyle('action', f.meta.size);
  const l = LABEL[id];
  if (!l) return 0;
  if (draw) {
    f.page.icon(l.icon, x, y, 4.5, COLORS.ink);
    f.page.text(l.label, x + 6, y, st, 'left', w - 6);
  }
  return f.page.pen.lineHeight(st) + 2;
}

/** What to ask the holder for this form: the pass page and email open it; the rest show a code. */
function askText(id: string, code?: string): string {
  if (id === 'email' || id === 'page') return PACK_COPY.askThem.page;
  return code ? PACK_COPY.askThem.code : '';
}

/** The "Ask them to" line under the form's head; returns its height (0 when there is none). */
function ask(
  f: Flow,
  id: string,
  x: number,
  y: number,
  w: number,
  code?: string,
  draw = true,
): number {
  const text = askText(id, code);
  if (!text) return 0;
  const st = typeStyle('caption', f.meta.size);
  const lines = f.page.pen.wrap(text, w, st, 2).length;
  if (draw) f.page.para(text, x, y, w, st, 2);
  return lines * f.page.pen.lineHeight(st) + 1;
}

/** One template's forms page: phones on top, Card at actual size and Paper with a loupe below. */
export function formsPage(
  f: Flow,
  t: PracticeTemplate,
  input: PracticeInput,
  first: boolean,
): void {
  f.start(`${PACK_COPY.forms} · ${t.name}`);
  const tabloid = f.g.page.w > 250;
  const k = tabloid ? 1 : 0.8;
  const cap = typeStyle('caption', f.meta.size);
  const code = input.codes.byTemplate[t.id];
  if (first)
    f.y +=
      f.page.para(PACK_COPY.alreadyIn, f.g.x, f.y, f.g.w, typeStyle('body', f.meta.size), 2) + 3;
  const phones: ('wallet' | 'email' | 'page')[] = [
    ...(t.forms.includes('wallet') ? (['wallet'] as const) : []),
    ...(t.forms.includes('wallet') || t.forms.includes('page') ? (['email'] as const) : []),
    ...(t.forms.includes('page') ? (['page'] as const) : []),
  ];
  const pw = PHONE.w * k;
  const gap = phones.length > 1 ? (f.g.w - phones.length * pw) / (phones.length - 1) : 0;
  const used = head(f, 'wallet', 0, 0, 1, false);
  const askH = Math.max(0, ...phones.map((id) => ask(f, id, 0, 0, pw, code, false)));
  let bottom = f.y;
  phones.forEach((id, i) => {
    const x = f.g.x + i * (pw + gap);
    head(f, id, x, f.y, pw);
    ask(f, id, x, f.y + used, pw, code);
    const top = f.y + used + askH;
    phoneScreen(
      f,
      id,
      t.art,
      { x, y: top, w: pw, h: PHONE.h * k },
      id === 'email' ? undefined : code,
    );
    const label = fillExample(PACK_COPY.shownAt, { n: String(Math.round(k * 100)) });
    f.page.text(label, x, top + PHONE.h * k + 1, cap);
    bottom = Math.max(bottom, top + PHONE.h * k + 1 + f.page.pen.lineHeight(cap));
  });
  const wantsCard = t.forms.includes('card');
  const wantsPaper = t.forms.includes('paper');
  if (phones.length > 0 && !wantsCard && !wantsPaper) return;
  f.y = bottom + (phones.length > 0 ? 5 : 0);
  if (wantsCard) card(f, t, code);
  if (wantsPaper) paper(f, t, code, wantsCard ? CARD.w + 6 : 0, tabloid ? 0.5 : 0.3);
}

function card(f: Flow, t: PracticeTemplate, code: string | undefined): void {
  const cap = typeStyle('caption', f.meta.size);
  const used = head(f, 'card', f.g.x, f.y, CARD.w);
  const a = ask(f, 'card', f.g.x, f.y + used, CARD.w, code);
  const y = f.y + used + a;
  passFace(f, t.art, { x: f.g.x, y, w: CARD.w, h: CARD.h }, code, true);
  f.page.text(PACK_COPY.actualSize, f.g.x, y + CARD.h + 1, cap);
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
  const loupe = d ? codeOuter(d, area).outer + 4 : 0;
  const x = f.g.x + left;
  const used = head(f, 'paper', x, f.y, 40);
  const a = ask(f, 'paper', x, f.y + used, f.g.w - left, code);
  const cap = typeStyle('caption', f.meta.size);
  const top = f.y + used + a;
  const room = {
    w: f.g.w - left - loupe - 6,
    h: contentBottom(f.g) - top - 2 - f.page.pen.lineHeight(cap),
  };
  const s = Math.max(0.15, Math.min(want, room.w / spec.widthMm, room.h / spec.heightMm));
  const w = spec.widthMm * s;
  const h = spec.heightMm * s;
  const mark = paperSheet(f.page, f, t.art, { x, y: top, w, h });
  if (d) {
    const lx = f.g.x + f.g.w - loupe + 2;
    const ly = top + h * 0.55 + mark.h / 2 - (loupe - 4) / 2;
    putCode(f.page, d, lx, ly, area, f.meta.accent);
    f.page.line(
      mark.x + mark.w,
      mark.y + mark.h / 2,
      lx,
      ly + (loupe - 4) / 2,
      COLORS.ink,
      pt(0.5),
      [1, 1],
    );
    f.page.text(PACK_COPY.loupe, lx - 4, ly + loupe, cap);
  }
  f.page.text(
    fillExample(PACK_COPY.paperAt, { paper: spec.label, n: String(Math.round(s * 100)) }),
    x,
    top + h + 1,
    cap,
  );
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
