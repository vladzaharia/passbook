import { PERSONAS } from '../../../shared/staff-training/personas.ts';
import { COLORS } from './pdf-kit.ts';
import { KIT_PRINT_COPY } from './staff-kit-copy.ts';
import { foldHeight, passFace, phoneScreen } from './staff-kit-practice-art.ts';
import { fillExample, PACK_COPY } from './staff-kit-practice-copy.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeTemplate } from './staff-kit-practice-input.ts';
import { partPill } from './staff-kit-practice-meet-cover.ts';
import { type ChipStyle, chip, chipSize } from './staff-kit-shapes.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/** The phone and the card at actual size, in mm. */
export const PHONE = { w: 71.5, h: 147 };
export const CARD = { w: 85.6, h: 54 };
export type PhoneId = 'wallet' | 'email' | 'page';

const LABEL: Record<string, { label: string; icon: string }> = Object.fromEntries([
  ...KIT_PRINT_COPY.forms.map((x) => [x.id, x]),
  ['email', KIT_PRINT_COPY.emailForm],
]);

export const formLabel = (id: string): string => LABEL[id]?.label ?? '';

/** The phones a template shows: Wallet, the email that brings it, and the pass page. */
export function phonesOf(t: PracticeTemplate): PhoneId[] {
  const wallet = t.forms.includes('wallet');
  const page = t.forms.includes('page');
  return [
    ...(wallet ? (['wallet'] as const) : []),
    ...(wallet || page ? (['email'] as const) : []),
    ...(page ? (['page'] as const) : []),
  ];
}

/** The form's pictogram and name; returns its height. */
export function head(f: Flow, id: string, x: number, y: number, w: number, draw = true): number {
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

/** How wide the form's pictogram and name stand. */
export function headWidth(f: Flow, id: string): number {
  const name =
    MEET_COPY.accepted.forms[id as keyof typeof MEET_COPY.accepted.forms] ?? formLabel(id);
  return 8 + f.page.pen.measure(name, typeStyle('heading', f.meta.size));
}

/** The scale under the name, as an eyebrow ("SHOWN AT 80%"); returns its height. */
export function scale(f: Flow, text: string, x: number, y: number, draw = true): number {
  const st = { ...typeStyle('eyebrow', f.meta.size), color: COLORS.muted };
  if (draw) f.page.text(text, x, y, st);
  return f.page.pen.lineHeight(st) + 2.5;
}

/** "ASK THEM TO" and what to ask, on one line; returns its height (0 when there is none). */
export function ask(f: Flow, text: string, x: number, y: number, w: number, draw = true): number {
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

/** The labels under a lower form: name, scale and ask; returns their height. */
export function labels(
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

/** The card at actual size with its labels; `side` sets the labels beside it. Returns its height. */
export function cardAt(
  f: Flow,
  t: PracticeTemplate,
  code: string | undefined,
  x: number,
  y: number,
  w: number,
  side = false,
): number {
  passFace(f, t.art, { x, y, w: CARD.w, h: CARD.h }, code, true);
  const text = code ? PACK_COPY.askThem.card : '';
  if (!side) return CARD.h + labels(f, 'card', x, y + CARD.h, w, PACK_COPY.actualSize, text);
  const lx = x + CARD.w + 8;
  const lh = labels(f, 'card', lx, 0, w - CARD.w - 8, PACK_COPY.actualSize, text, false);
  labels(f, 'card', lx, y + (CARD.h - lh) / 2 - 1.5, w - CARD.w - 8, PACK_COPY.actualSize, text);
  return CARD.h;
}

/**
 * A row of phones from `top`: folded just under their codes when `fold`, so nothing on a screen is cut,
 * then the labels under each. Returns the row's bottom.
 */
export function phoneRow(
  f: Flow,
  t: PracticeTemplate,
  ids: PhoneId[],
  xs: number[],
  top: number,
  k: number,
  fold: boolean,
  code: string | undefined,
  time = true,
): number {
  const pw = PHONE.w * k;
  const ph = PHONE.h * k;
  const codeOf = (id: PhoneId) => (id === 'email' ? undefined : code);
  const crop = fold
    ? Math.min(ph, Math.max(0, ...ids.map((id) => foldHeight(f, id, t.art, codeOf(id), pw, time))))
    : ph;
  ids.forEach((id, i) => {
    const box = { x: xs[i] ?? f.g.x, y: top, w: pw, h: ph };
    phoneScreen(f, id, t.art, box, codeOf(id), time ? PACK_COPY.phoneTime : undefined, fold);
  });
  if (crop < ph)
    f.page.rect(
      { x: f.g.x - 1, y: top + crop, w: f.g.w + 2, h: ph - crop + 1 },
      { fill: COLORS.white },
    );
  const shown = fillExample(PACK_COPY.shownAt, { n: String(Math.round(k * 100)) });
  let bottom = top + crop;
  ids.forEach((id, i) => {
    const x = xs[i] ?? f.g.x;
    const next = xs[i + 1] ?? f.g.x + f.g.w;
    let y = top + crop + 2;
    y += head(f, id, x, y, next - x);
    y += scale(f, shown, x, y);
    y += ask(f, id === 'email' ? PACK_COPY.askThem.email : '', x, y, f.g.x + f.g.w - x);
    bottom = Math.max(bottom, y);
  });
  return bottom;
}

/** P1 Taylor and the grey READ pill, on the title row's right: whose pass the forms are. */
export function personaChip(f: Flow): void {
  const p = PERSONAS.p1;
  const lh = (st: Parameters<typeof f.page.text>[3]) => f.page.pen.lineHeight(st);
  const mid = f.y - pt(12) - lh(typeStyle('title', f.meta.size)) / 2;
  const read = partPill(f.meta.accent, true);
  const rs = chipSize(f.page, MEET_COPY.read, read);
  let x = f.g.x + f.g.w - rs.w;
  chip(f.page, MEET_COPY.read, x, mid - rs.h / 2, read);
  const name = typeStyle('heading', f.meta.size);
  const first = (p.name ?? '').split(' ')[0] ?? '';
  x -= pt(10) + f.page.pen.measure(first, name);
  f.page.text(first, x, mid - lh(name) / 2, name);
  const box: ChipStyle = {
    st: { ...typeStyle('caption', f.meta.size), font: 'semibold', color: f.meta.accent, lh: 1.2 },
    stroke: f.meta.accent,
    w: pt(1),
    r: pt(3),
    padX: pt(5),
    padY: pt(4),
  };
  const bs = chipSize(f.page, p.label ?? '', box);
  x -= pt(7) + bs.w;
  chip(f.page, p.label ?? '', x, mid - bs.h / 2, box);
}
