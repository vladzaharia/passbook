import { PERSONAS } from '../../../shared/staff-training/personas.ts';
import type { TextStyle } from './pdf-kit.ts';
import { orgFit } from './staff-kit-door-accept.ts';
import { SPIKE_OUT } from './staff-kit-guide.ts';
import type { KitPage } from './staff-kit-model.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import {
  codeAreaMm,
  codeDrawing,
  codeOuter,
  type Flow,
  putCode,
} from './staff-kit-practice-flow.ts';
import type { PassArt } from './staff-kit-practice-input.ts';
import { logoMark } from './staff-kit-practice-meet-accepted-art.ts';
import { tint as shade, waves } from './staff-kit-shapes.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

const EDGE = '#9aa3af';
const BAR = '#cbd2da';
const HOLDER = (PERSONAS.p1.name ?? '').split(' ')[0] ?? '';
/** The spike corners stand this far outside the box. */
const BRACKET = SPIKE_OUT;

const tint = (f: Flow, role: 'action' | 'body' | 'caption', color: string) => ({
  ...typeStyle(role, f.meta.size),
  color,
});

/** The size of a form's code box, for placing things around it. */
function codeBox(f: Flow, text: string): number {
  return codeOuter(codeDrawing(text), codeAreaMm(f.meta.size, f.g.page.w > 250)).outer;
}

/** A code, centred in a box. */
function codeAt(f: Flow, text: string, x: number, y: number, w: number, h: number): void {
  const d = codeDrawing(text);
  const area = codeAreaMm(f.meta.size, f.g.page.w > 250);
  const o = codeOuter(d, area).outer;
  putCode(f.page, d, x + (w - o) / 2, y + (h - o) / 2, area, f.meta.accent, true);
}

/** The org's mark and name in `color`, the lozenge in `cut`; `fit` shrinks then wraps the name whole. Returns the height. */
function orgHead(
  f: Flow,
  x: number,
  y: number,
  w: number,
  color: string,
  cut: string,
  fit = false,
): number {
  const { page } = f;
  const s = 4.2;
  page.rect({ x, y, w: s, h: s }, { fill: color, r: s * 0.18 });
  const cx = x + s / 2;
  page.poly(
    [
      [cx, y + s * 0.18],
      [cx + s * 0.16, y + s / 2],
      [cx, y + s * 0.82],
      [cx - s * 0.16, y + s / 2],
    ],
    { fill: cut },
  );
  if (fit) {
    const { st, lines } = orgFit(page.pen, f.meta.orgName, w - s - 2);
    const lh = page.pen.lineHeight(st);
    const top = y + Math.max(0, (s - lines.length * lh) / 2);
    for (const [i, l] of lines.entries()) page.text(l, x + s + 2, top + i * lh, { ...st, color });
    return Math.max(s, lines.length * lh);
  }
  const st = { ...typeStyle('caption', f.meta.size), font: 'semibold' as const, color };
  page.para(f.meta.orgName, x + s + 2, y + (s - page.pen.lineHeight(st)) / 2, w - s - 2, st, 1);
  return s;
}

const labelSt = (f: Flow, art: PassArt) => ({
  ...typeStyle('eyebrow', f.meta.size),
  color: art.label,
});
const codeTextSt = (f: Flow, art: PassArt) => ({
  ...typeStyle('caption', f.meta.size),
  font: 'mono' as const,
  color: art.fg,
});

/** The first two fields side by side, as on Wallet's front; folded, only the first if the pair would cut. */
function fieldPair(
  f: Flow,
  art: PassArt,
  x: number,
  y: number,
  w: number,
  draw: boolean,
  small = false,
): number {
  const label = labelSt(f, art);
  const value = tint(f, small ? 'caption' : 'body', art.fg);
  const fits = art.fields
    .slice(0, 2)
    .every((d) => f.page.pen.measure(d.value, value) <= (w - 4) / 2);
  const shown = art.fields.slice(0, small && !fits ? 1 : 2);
  const cw = shown.length === 1 ? w : (w - 4) / 2;
  let h = 0;
  shown.forEach((field, i) => {
    const lx = x + i * (cw + 4);
    const lh = f.page.pen.lineHeight(label);
    const vh = f.page.pen.paraHeight(field.value, cw, value, small ? 1 : 2);
    if (draw) {
      f.page.para(field.label, lx, y, cw, label, 1);
      f.page.para(field.value, lx, y + lh, cw, value, small ? 1 : 2);
    }
    h = Math.max(h, lh + vh);
  });
  return h;
}

/**
 * The template's own pass, drawn from its colours and fields under the org's mark and name. `wide` puts the
 * code at the right (a card); otherwise it sits under the fields. The pass code prints under the code, or at
 * the card's foot. No code is drawn when the kit has no pass on the template.
 */
export function passFace(
  flow: Flow,
  art: PassArt,
  box: { x: number; y: number; w: number; h: number },
  code: string | undefined,
  wide = false,
  fold = false,
): void {
  // An actual-size card is the real card on any paper, so it keeps Letter's type and code.
  const f = wide ? letterView(flow) : flow;
  const { page } = f;
  const { x, y, w, h } = box;
  page.rect(box, { fill: art.bg, stroke: EDGE, w: pt(0.75), r: 3 });
  const lh = (s: TextStyle) => page.pen.lineHeight(s);
  const o = code ? codeBox(f, code) : 0;
  const side = wide && code ? o + 2 * BRACKET + 6 : 0;
  const textW = w - 8 - side;
  const ctH = code ? lh(codeTextSt(f, art)) : 0;
  const head = orgHead(f, x + 4, y + 4, wide ? w - 8 : textW, art.fg, art.bg, wide);
  let ty = y + 4 + head + (fold ? 2 : 3);
  const region = o + 2 * BRACKET + (fold ? 2 : 4);
  const limit = wide || !code ? y + h - 3 - ctH : y + h - region - ctH - 1;
  const label = labelSt(f, art);
  const value = tint(f, 'body', art.fg);
  let rest = art.fields;
  if (!wide && art.fields.length >= 2) {
    const ph = fieldPair(f, art, x + 4, ty, textW, false, fold);
    if (ty + ph <= limit + 0.01) {
      fieldPair(f, art, x + 4, ty, textW, true, fold);
      ty += ph + 2;
      rest = art.fields.slice(2);
    }
  }
  for (const field of rest) {
    const need = (field.label ? lh(label) : 0) + lh(value) + 2;
    if (ty + need > limit) break;
    if (field.label) ty += page.para(field.label, x + 4, ty, textW, label, 1);
    ty += page.para(field.value, x + 4, ty, textW, value, 1) + 2;
  }
  if (!code) return;
  const ct = codeTextSt(f, art);
  if (wide) {
    const top = Math.max(y + (h - o) / 2, y + 5 + head + BRACKET);
    codeAt(f, code, x + w - side, top, side, o);
    page.text(code, x + 4, y + h - 3 - ctH, ct);
    return;
  }
  const cy = y + h - region - ctH - (fold ? 0 : 1);
  codeAt(f, code, x, cy, w, region);
  page.text(code, x, cy + region, ct, 'center', w);
}

function letterView(f: Flow): Flow {
  if (f.meta.size === 'standard' && f.g.page.w <= 250) return f;
  const g = { ...f.g, page: { ...f.g.page, w: 215.9 } };
  return Object.assign(Object.create(f) as Flow, { meta: { ...f.meta, size: 'standard' }, g });
}

/** The "Your pass is ready" email on a phone, down to its button. Returns the height. */
function mail(f: Flow, art: PassArt, x: number, y: number, w: number, draw = true): number {
  const { page } = f;
  const m = MEET_COPY.accepted;
  const tx = x + 5;
  const tw = w - 10;
  const head = typeStyle('action', f.meta.size);
  const body = typeStyle('body', f.meta.size);
  const run = (t: string, st: typeof body, at: number) =>
    draw ? page.para(t, tx, at, tw, st) : page.pen.paraHeight(t, tw, st);
  let cy = y + 2;
  if (draw) logoMark(page, tx, cy, 4.2, f.meta.accent);
  if (draw) {
    const org = { ...typeStyle('caption', f.meta.size), font: 'semibold' as const };
    page.para(
      f.meta.orgName,
      tx + 6.2,
      cy + (4.2 - page.pen.lineHeight(org)) / 2,
      tw - 6.2,
      org,
      1,
    );
  }
  cy += 4.2 + 2;
  cy += run(m.mailReady, head, cy) + 2;
  if (draw) page.rect({ x: tx, y: cy, w: tw, h: pt(0.75) }, { fill: BAR });
  cy += 3;
  cy += run(m.mailHi(HOLDER), body, cy) + 1.5;
  cy += run(m.mailLine(f.meta.orgName), body, cy) + 3;
  const b = { x: tx, y: cy, w: tw, h: 9 };
  if (draw) {
    page.rect(b, { fill: art.bg, r: 2 });
    const st = tint(f, 'body', art.fg);
    page.text(m.openPass, b.x, b.y + (b.h - page.pen.lineHeight(st)) / 2, st, 'center', b.w);
  }
  return cy + b.h - y;
}

/** A face's height when folded: the org line, the first two fields, the code and its text. */
function foldFace(f: Flow, art: PassArt, code: string | undefined, w: number): number {
  const pair = art.fields.length >= 2 ? fieldPair(f, art, 0, 0, w - 8, false, true) + 2 : 0;
  const o = code
    ? codeBox(f, code) + 2 * BRACKET + 2 + f.page.pen.lineHeight(codeTextSt(f, art))
    : 20;
  return 4 + 4.2 + 2 + pair + o;
}

/** Status bar, then the gap above the face (and the page's address bar). */
const faceTop = (id: 'wallet' | 'email' | 'page', time: boolean, fold = false): number =>
  (time ? 7 : 0) + (fold ? 3 : 9) + (id === 'page' ? 5 : 0);

/**
 * How tall a folded phone is to just under its code: the email shows down to its button. Used to crop
 * phones so nothing on them is ever cut.
 */
export function foldHeight(
  f: Flow,
  id: 'wallet' | 'email' | 'page',
  art: PassArt,
  code: string | undefined,
  w: number,
  time = true,
): number {
  if (id === 'email') return (time ? 7 : 0) + 6 + mail(f, art, 0, 0, w - 6, false) + 4;
  return faceTop(id, time, true) + foldFace(f, art, code, w - 6) + 1.5;
}

/** A phone at scale: the frame and what is on its screen, for Wallet, the email or the pass page. */
export function phoneScreen(
  f: Flow,
  id: 'wallet' | 'email' | 'page',
  art: PassArt,
  box: { x: number; y: number; w: number; h: number },
  code: string | undefined,
  time?: string,
  fold = false,
): void {
  const { page } = f;
  const { x, w, h } = box;
  page.rect(box, { stroke: '#14141a', w: pt(1.25), r: 7 * (w / 71.5) });
  let y = box.y;
  if (time) {
    const st = { ...typeStyle('caption', f.meta.size), font: 'semibold' as const };
    page.text(time, x + 5, y + 3.5, st);
    page.rect({ x: x + w / 2 - 6, y: y + 3.5, w: 12, h: 3 }, { fill: '#14141a', r: 1.5 });
    page.rect({ x: x + w - 11, y: y + 4.2, w: 6, h: 2.4 }, { stroke: '#14141a', w: pt(0.9), r: 1 });
    y += 7;
  }
  const ix = x + 3;
  const iw = w - 6;
  if (id === 'email') {
    mail(f, art, ix, y + 6, iw);
    return;
  }
  let top = y + (fold ? 3 : 9);
  if (id === 'page') {
    page.rect({ x: ix, y: top - 3, w: iw, h: 5 }, { fill: '#eef0f3', r: 2.5 });
    const st = { ...typeStyle('caption', f.meta.size), font: 'semibold' as const };
    page.text(
      MEET_COPY.accepted.yourPass,
      ix,
      top - 3 + (5 - page.pen.lineHeight(st)) / 2,
      st,
      'center',
      iw,
    );
    top += 5;
  }
  const o = code ? codeBox(f, code) : 0;
  const faceH = fold
    ? foldFace(f, art, code, iw)
    : Math.min(h - (top - box.y) - 6, code ? o + 2 * BRACKET + 50 : 70);
  passFace(f, art, { x: ix, y: top, w: iw, h: faceH }, code, false, fold);
}

/**
 * Paper whole: a white sheet with soft guilloche waves, the org's mark and name, then the holder's name.
 * Returns the box the code sits in and where the header ends, so the loupe never covers the name.
 */
export function paperSheet(
  page: KitPage,
  f: Flow,
  art: PassArt,
  box: { x: number; y: number; w: number; h: number },
  holder: string,
): { mark: { x: number; y: number; w: number; h: number }; header: number } {
  const { x, y, w, h } = box;
  page.rect(box, { fill: '#ffffff', stroke: '#14141a', w: pt(1), r: 1 });
  waves(page, { x: x + 0.6, y: y + 0.6, w: w - 1.2, h: h - 1.2 }, shade(art.bg, 0.22), h / 15);
  const s = Math.min(5, w * 0.08);
  logoMark(page, x + 4, y + 4, s, art.bg);
  const org = { ...typeStyle('caption', f.meta.size), font: 'semibold' as const };
  page.para(
    f.meta.orgName,
    x + 6 + s,
    y + 4 + (s - page.pen.lineHeight(org)) / 2,
    w - 10 - s,
    org,
    1,
  );
  const name = typeStyle('heading', f.meta.size);
  const ny = y + 4 + s + 5;
  page.text(holder, x + 3, ny, name, 'center', w - 6);
  const header = ny + page.pen.lineHeight(name);
  const size = 8;
  const mark = { x: x + w / 2 - size / 2, y: Math.max(header + 4, y + h * 0.55), w: size, h: size };
  page.rect(mark, { stroke: '#14141a', w: pt(1) });
  return { mark, header };
}
