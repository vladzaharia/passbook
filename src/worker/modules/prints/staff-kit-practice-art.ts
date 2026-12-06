import { SPIKE_OUT } from './staff-kit-guide.ts';
import type { KitPage } from './staff-kit-model.ts';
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

/**
 * The template's own pass, drawn from its colours, logo words and fields. `wide` puts the code at the right
 * (a card); otherwise it sits under the fields. No code is drawn when the kit has no pass on the template.
 */
export function passFace(
  f: Flow,
  art: PassArt,
  box: { x: number; y: number; w: number; h: number },
  code: string | undefined,
  wide = false,
): void {
  const { page } = f;
  const { x, y, w, h } = box;
  page.rect(box, { fill: art.bg, stroke: EDGE, w: pt(0.75), r: 3 });
  const lh = (s: ReturnType<typeof tint>) => page.pen.lineHeight(s);
  const logo = tint(f, 'action', art.fg);
  const o = code ? codeBox(f, code) : 0;
  const side = wide && code ? o + 2 * BRACKET + 6 : 0;
  const textW = w - 8 - side;
  let ty = y + 4;
  ty += page.para(art.logo, x + 4, ty, textW, logo, 1) + 3;
  const limit = wide || !code ? y + h - 3 : y + h - o - 2 * BRACKET - 4;
  const label = tint(f, 'caption', art.label);
  const value = tint(f, 'body', art.fg);
  for (const field of art.fields) {
    const need = (field.label ? lh(label) : 0) + lh(value) + 2;
    if (ty + need > limit) break;
    if (field.label) ty += page.para(field.label, x + 4, ty, textW, label, 1);
    ty += page.para(field.value, x + 4, ty, textW, value, 1) + 2;
  }
  if (!code) return;
  if (wide) codeAt(f, code, x + w - side, y, side, h);
  else codeAt(f, code, x, y + h - o - 2 * BRACKET - 4, w, o + 2 * BRACKET + 4);
}

/** The "Open your pass" email on a phone. */
function mail(f: Flow, art: PassArt, x: number, y: number, w: number): void {
  const { page } = f;
  page.icon('mail', x + 5, y + 6, 6, '#14141a');
  const head = typeStyle('action', f.meta.size);
  y += 6 + 8;
  y += page.para(art.logo, x + 5, y, w - 10, head, 2) + 2;
  for (const i of [0, 1, 2]) {
    page.rect(
      { x: x + 5, y: y + i * 4, w: (w - 10) * (i === 2 ? 0.6 : 1), h: 1.6 },
      { fill: BAR, r: 0.8 },
    );
  }
  const b = { x: x + 5, y: y + 16, w: w - 10, h: 9 };
  page.rect(b, { fill: art.bg, r: 2 });
  const st = tint(f, 'body', art.fg);
  page.text('Open your pass', b.x, b.y + (b.h - page.pen.lineHeight(st)) / 2, st, 'center', b.w);
}

/** A face's height when folded: the logo and the code, nothing below. */
function foldFace(f: Flow, art: PassArt, code: string | undefined, w: number): number {
  const logo = f.page.pen.paraHeight(art.logo, w - 8, tint(f, 'action', art.fg), 1);
  const o = code ? codeBox(f, code) + 2 * BRACKET + 4 : 20;
  return 4 + logo + 3 + o + 0.5;
}

/** Status bar, then the gap above the face (and the page's address bar). */
const faceTop = (id: 'wallet' | 'email' | 'page', time: boolean): number =>
  (time ? 7 : 0) + 9 + (id === 'page' ? 5 : 0);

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
  if (id === 'email') {
    const head = f.page.pen.paraHeight(art.logo, w - 16, typeStyle('action', f.meta.size), 2);
    return (time ? 7 : 0) + 6 + 14 + head + 2 + 16 + 9 + 4;
  }
  return faceTop(id, time) + foldFace(f, art, code, w - 6) + 1.5;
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
  let top = y + 9;
  if (id === 'page') {
    page.rect({ x: ix, y: top - 3, w: iw, h: 5 }, { fill: BAR, r: 2.5 });
    top += 5;
  }
  const o = code ? codeBox(f, code) : 0;
  const faceH = fold
    ? foldFace(f, art, code, iw)
    : Math.min(h - (top - box.y) - 6, code ? o + 2 * BRACKET + 50 : 70);
  passFace(f, art, { x: ix, y: top, w: iw, h: faceH }, code);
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
  page.para(art.logo, x + 6 + s, y + 4 + (s - page.pen.lineHeight(org)) / 2, w - 10 - s, org, 1);
  const name = typeStyle('heading', f.meta.size);
  const ny = y + 4 + s + 5;
  page.text(holder, x + 3, ny, name, 'center', w - 6);
  const header = ny + page.pen.lineHeight(name);
  const size = 8;
  const mark = { x: x + w / 2 - size / 2, y: Math.max(header + 4, y + h * 0.55), w: size, h: size };
  page.rect(mark, { stroke: '#14141a', w: pt(1) });
  return { mark, header };
}
