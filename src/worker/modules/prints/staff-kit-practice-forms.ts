import { PAPER_SPECS, type PaperSize } from '../../../passkit/template/paper-sizes.ts';
import { COLORS } from './pdf-kit.ts';
import { KIT_PRINT_COPY } from './staff-kit-copy.ts';
import { contentBottom } from './staff-kit-furniture.ts';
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

/** The form's code centred in a box, with its quiet zone and brackets. */
function codeIn(
  f: Flow,
  text: string | undefined,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  if (!text) return;
  const d = codeDrawing(text);
  const area = codeAreaMm(f.meta.size, f.g.page.w > 250);
  const o = codeOuter(d, area).outer;
  putCode(f.page, d, x + (w - o) / 2, y + (h - o) / 2, area);
}

function head(f: Flow, id: string, x: number, y: number, w: number): number {
  const st = typeStyle('action', f.meta.size);
  const l = LABEL[id];
  if (!l) return 0;
  f.page.icon(l.icon, x, y, 4.5, COLORS.ink);
  f.page.text(l.label, x + 6, y, st, 'left', w - 6);
  return f.page.pen.lineHeight(st) + 2;
}

function phone(f: Flow, id: string, x: number, y: number, k: number, code?: string): number {
  const w = PHONE.w * k;
  const h = PHONE.h * k;
  const used = head(f, id, x, y, w);
  f.page.rect({ x, y: y + used, w, h }, { stroke: COLORS.ink, w: pt(1.25), r: 7 * k });
  if (id === 'email') {
    const st = typeStyle('body', f.meta.size);
    f.page.icon('mail', x + w / 2 - 5, y + used + h / 3 - 10, 10, COLORS.ink);
    f.page.rect(
      { x: x + 6, y: y + used + h / 3 + 6, w: w - 12, h: 9 },
      { stroke: COLORS.ink, w: pt(1), r: 2 },
    );
    f.page.text(
      'Open your pass',
      x + 6,
      y + used + h / 3 + 6 + (9 - f.page.pen.lineHeight(st)) / 2,
      st,
      'center',
      w - 12,
    );
  } else codeIn(f, code, x, y + used, w, h);
  return used + h;
}

function ask(f: Flow, id: string, x: number, y: number, w: number, code?: string): number {
  const st = typeStyle('caption', f.meta.size);
  const text = id === 'email' || id === 'page' ? PACK_COPY.askThem.page : PACK_COPY.askThem.code;
  if (text === PACK_COPY.askThem.code && !code) return 0;
  return f.page.para(text, x, y, w, st, 2);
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
  const phones = [
    ...(t.forms.includes('wallet') ? ['wallet'] : []),
    ...(t.forms.includes('wallet') || t.forms.includes('page') ? ['email'] : []),
    ...(t.forms.includes('page') ? ['page'] : []),
  ];
  const pw = PHONE.w * k;
  const gap = phones.length > 1 ? (f.g.w - phones.length * pw) / (phones.length - 1) : 0;
  let bottom = f.y;
  phones.forEach((id, i) => {
    const x = f.g.x + i * (pw + gap);
    const used = phone(f, id, x, f.y, k, code);
    const a = ask(f, id, x, f.y + used + 1, pw, code);
    f.page.text(
      fillExample(PACK_COPY.shownAt, { n: String(Math.round(k * 100)) }),
      x,
      f.y + used + 1 + a,
      cap,
    );
    bottom = Math.max(bottom, f.y + used + a + 1 + f.page.pen.lineHeight(cap));
  });
  const y = bottom + 5;
  const wantsCard = t.forms.includes('card');
  const wantsPaper = t.forms.includes('paper');
  if (phones.length > 0 && (wantsCard || wantsPaper)) f.y = y;
  else if (phones.length > 0) return;
  else f.y = y;
  if (wantsCard) {
    const used = head(f, 'card', f.g.x, f.y, CARD.w);
    f.page.rect(
      { x: f.g.x, y: f.y + used, w: CARD.w, h: CARD.h },
      { stroke: COLORS.ink, w: pt(1.25), r: 3 },
    );
    codeIn(f, code, f.g.x, f.y + used, CARD.w, CARD.h);
    f.page.text(PACK_COPY.actualSize, f.g.x, f.y + used + CARD.h + 1, cap);
    if (code)
      f.page.para(
        PACK_COPY.askThem.code,
        f.g.x,
        f.y + used + CARD.h + 1 + f.page.pen.lineHeight(cap),
        CARD.w,
        cap,
        2,
      );
  }
  if (wantsPaper) paper(f, t, code, wantsCard ? CARD.w + 6 : 0, tabloid ? 0.5 : 0.3);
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
  const used = head(f, 'paper', f.g.x + left, f.y, 40);
  const room = { w: f.g.w - left - loupe - 6, h: contentBottom(f.g) - f.y - used - 12 };
  const s = Math.max(0.15, Math.min(want, room.w / spec.widthMm, room.h / spec.heightMm));
  const w = spec.widthMm * s;
  const h = spec.heightMm * s;
  const x = f.g.x + left;
  const y = f.y + used;
  f.page.rect({ x, y, w, h }, { stroke: COLORS.ink, w: pt(1), r: 1 });
  for (let i = 0; i < 4; i++)
    f.page.line(x + 4, y + 6 + i * 4, x + w - 4, y + 6 + i * 4, COLORS.ink, pt(0.5), [1, 1]);
  const mark = { x: x + w / 2 - 4, y: y + h / 2 - 4, w: 8, h: 8 };
  f.page.rect(mark, { stroke: COLORS.ink, w: pt(1) });
  const lx = f.g.x + f.g.w - loupe + 2;
  if (d) {
    putCode(f.page, d, lx, y + h / 2 - (loupe - 4) / 2, area);
    f.page.line(
      mark.x + mark.w,
      mark.y,
      lx,
      y + h / 2 - (loupe - 4) / 2,
      COLORS.ink,
      pt(0.5),
      [1, 1],
    );
    f.page.text(
      PACK_COPY.loupe,
      lx - 4,
      y + h / 2 + (loupe - 4) / 2 + 3,
      typeStyle('caption', f.meta.size),
    );
  }
  const label = fillExample(PACK_COPY.paperAt, {
    paper: spec.label,
    n: String(Math.round(s * 100)),
  });
  f.page.text(label, x, y + h + 1, typeStyle('caption', f.meta.size));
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
      f.page.rect({ x: f.g.x, y, w: pw, h: ph }, { stroke: COLORS.ink, w: pt(1.25), r: 5 });
      codeIn(f, code, f.g.x, y, pw, ph);
      f.page.text(LABEL.wallet?.label ?? '', f.g.x, y + ph + 1, cap);
    }
    if (t.forms.includes('card')) {
      const cx = f.g.x + pw + 12;
      f.page.rect({ x: cx, y, w: CARD.w, h: CARD.h }, { stroke: COLORS.ink, w: pt(1.25), r: 3 });
      codeIn(f, code, cx, y, CARD.w, CARD.h);
      f.page.text(PACK_COPY.actualSize, cx, y + CARD.h + 1, cap);
    }
  });
}
