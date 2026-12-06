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

/** A phone at scale: the frame and what is on its screen, for Wallet, the email or the pass page. */
export function phoneScreen(
  f: Flow,
  id: 'wallet' | 'email' | 'page',
  art: PassArt,
  box: { x: number; y: number; w: number; h: number },
  code: string | undefined,
  time?: string,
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
  const faceH = Math.min(h - (top - box.y) - 6, code ? o + 2 * BRACKET + 50 : 70);
  passFace(f, art, { x: ix, y: top, w: iw, h: faceH }, code);
}

/** Paper whole: a sheet with the pass's header band and rows; returns the box the code sits in. */
export function paperSheet(
  page: KitPage,
  f: Flow,
  art: PassArt,
  box: { x: number; y: number; w: number; h: number },
): { x: number; y: number; w: number; h: number } {
  const { x, y, w, h } = box;
  page.rect(box, { fill: '#ffffff', stroke: '#14141a', w: pt(1), r: 1 });
  const band = Math.min(14, h * 0.14);
  page.rect({ x, y, w, h: band }, { fill: art.bg });
  const st = tint(f, 'caption', art.fg);
  page.para(art.logo, x + 3, y + (band - page.pen.lineHeight(st)) / 2, w - 6, st, 1);
  art.fields.forEach((_, i) => {
    page.rect(
      { x: x + 4, y: y + band + 6 + i * 5, w: (w - 8) * (i === 0 ? 0.7 : 0.45), h: 1.8 },
      { fill: BAR, r: 0.9 },
    );
  });
  const size = 8;
  const mark = { x: x + w / 2 - size / 2, y: y + h * 0.55, w: size, h: size };
  page.rect(mark, { stroke: '#14141a', w: pt(1) });
  return mark;
}
