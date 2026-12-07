import { COLORS } from './pdf-kit.ts';
import { ruleColor } from './staff-kit-guide.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import {
  emailArt,
  emailH,
  FORM_ICON,
  passTile,
  sheetArt,
  type TileText,
} from './staff-kit-practice-meet-accepted-art.ts';
import { hatched } from './staff-kit-shapes.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

const A = MEET_COPY.accepted;
type Kind = keyof typeof FORM_ICON;
type Box = { x: number; y: number; w: number; h: number };

/** The forms this door's passes come in: the email always, the others when a template has them. */
function kindsOf(input: PracticeInput): Kind[] {
  const has = (k: string) => input.templates.some((t) => (t.forms as string[]).includes(k));
  return (Object.keys(FORM_ICON) as Kind[]).filter((k) => k === 'email' || has(k));
}

/**
 * "The forms of one pass": a card per form with its icon, title, a small drawing and what to do,
 * three to a row; a short last row widens the printed card. Draws at `y` when `draw`. Returns the height.
 */
export function formCards(
  f: Flow,
  input: PracticeInput,
  x: number,
  w: number,
  tt: TileText,
  draw: boolean,
  y = 0,
): number {
  const p = f.page;
  const accent = ruleColor(f.meta);
  const kinds = kindsOf(input);
  const gap = pt(7);
  const col = (w - 2 * gap) / 3;
  const pad = pt(6);
  const head = { ...typeStyle('heading', f.meta.size), size: pt(10.5), lh: 1.15 };
  const ask = { ...typeStyle('action', f.meta.size), size: pt(9.5), lh: 1.2 };
  const small = { ...tt.code, size: pt(6.5) };
  const btn = { ...tt.sub, size: pt(8), font: 'semibold' as const };
  const artH = Math.max(pt(40), emailH(p, btn, small) + pt(8));
  const ic = pt(12);
  const t0 = input.templates[0];
  const sub = t0?.art.fields[0]?.value ?? '';
  const name = t0?.name ?? '';
  const rows: { k: Kind; span: number }[][] = [];
  for (let i = 0; i < kinds.length; i += 3) {
    const row = kinds.slice(i, i + 3).map((k) => ({ k, span: 1 }));
    const wide = row.find((c) => c.k === 'card') ?? row[0];
    if (wide) wide.span += 3 - row.length;
    rows.push(row);
  }
  let total = 0;
  for (const row of rows) {
    const widths = row.map((c) => c.span * col + (c.span - 1) * gap);
    const textW = (cw: number) => cw - 2 * pad;
    const h = Math.max(
      ...row.map((c, i) => {
        const cw = widths[i] ?? col;
        return (
          pad +
          Math.max(ic, p.pen.paraHeight(A.forms[c.k], textW(cw) - ic - pt(6), head)) +
          pt(4) +
          artH +
          pt(4) +
          p.pen.paraHeight(A.ask[c.k], textW(cw), ask) +
          pad
        );
      }),
    );
    if (draw) {
      let cx = x;
      row.forEach((c, i) => {
        const cw = widths[i] ?? col;
        const b = { x: cx, y: y + total, w: cw, h };
        p.rect(b, { stroke: COLORS.ink, w: pt(1), r: pt(6) });
        p.icon(FORM_ICON[c.k], b.x + pad, b.y + pad, ic, COLORS.ink);
        const hh = p.para(
          A.forms[c.k],
          b.x + pad + ic + pt(6),
          b.y + pad,
          textW(cw) - ic - pt(6),
          head,
        );
        const band = {
          x: b.x + pad,
          y: b.y + pad + Math.max(ic, hh) + pt(4),
          w: textW(cw),
          h: artH,
        };
        hatched(p, band, { color: '#e3e6ec', gap: pt(5) });
        art(f, c.k, band, name, sub, accent, tt, btn, small);
        p.para(A.ask[c.k], b.x + pad, band.y + artH + pt(4), textW(cw), ask);
        cx += cw + gap;
      });
    }
    total += h + gap;
  }
  return total - gap;
}

function art(
  f: Flow,
  k: Kind,
  band: Box,
  name: string,
  sub: string,
  accent: string,
  tt: TileText,
  btn: TileText['sub'],
  small: TileText['sub'],
): void {
  const p = f.page;
  const i = pt(4);
  const h = band.h - 2 * i;
  const centred = (w: number, hh = h): Box => ({
    x: band.x + (band.w - w) / 2,
    y: band.y + (band.h - hh) / 2,
    w,
    h: hh,
  });
  const tile = { ...tt, name: { ...tt.name, size: pt(9) }, sub: { ...tt.sub, size: pt(8) } };
  if (k === 'wallet') passTile(p, centred(band.w - 2 * i), name, sub, accent, tile);
  else if (k === 'card')
    passTile(p, centred(Math.min(band.w - 2 * i, h * 2.6)), name, sub, accent, tile);
  else if (k === 'email') emailArt(p, centred(band.w - 2 * i), btn, small);
  else sheetArt(p, centred(h * 0.78), name, k === 'page' ? accent : null, tile);
}
