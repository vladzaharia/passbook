import type { PaperDrawing } from '../../../web/paper/drawing.ts';
import { COLORS } from './pdf-kit.ts';
import { contentBottom, readableOn } from './staff-kit-furniture.ts';
import { PACK_COPY, type TagWords } from './staff-kit-practice-copy.ts';
import { codeAreaMm, codeOuter, type Flow, putCode } from './staff-kit-practice-flow.ts';
import { tagBox, tagHeight } from './staff-kit-tag.ts';
import { pt, typeStyle, type VERDICT_COLORS } from './staff-kit-tokens.ts';

export interface RowCode {
  drawing: PaperDrawing;
  label: string;
}

export interface RowSpec {
  disc?: string;
  title: string;
  icon?: string;
  doText?: string;
  tone?: keyof typeof VERDICT_COLORS;
  tag?: TagWords;
  seeText?: string;
  sound?: string;
  say?: string;
  codes?: RowCode[];
  tick?: boolean;
}

const PAD = 4;
const DISC = 6.5;
const TICK = 6;
/** The CODE brackets stand 0.08 in outside the box. */
const BRACKET = 2.04;
const LABEL_GAP = BRACKET + 2;

/** One row of a list: the codes at the sides, the step in the middle. A row and its code never separate. */
export function row(f: Flow, r: RowSpec): void {
  const { g, meta } = f;
  const size = meta.size;
  const area = codeAreaMm(size, g.page.w > 250);
  const codes = r.codes ?? [];
  const first = codes[0];
  const co = first ? codeOuter(first.drawing, area).outer : 0;
  const colW = first ? co + 2 * BRACKET + 4 : 0;
  const bw = g.w - colW * (codes.length > 1 ? 2 : codes.length);
  const left = codes.length > 1 || (codes.length === 1 && f.side === 'L');
  const bx = g.x + (left ? colW : 0);
  const body = typeStyle('body', size);
  const cap = typeStyle('caption', size);
  const head = typeStyle('action', size);
  const lh = f.page.pen.lineHeight.bind(f.page.pen);
  const doW = bw - 7;
  const doLines = r.doText ? f.page.pen.wrap(r.doText, doW, body, 3).length : 0;
  let bodyH = Math.max(DISC, lh(head)) + 2;
  if (r.doText) bodyH += doLines * lh(body) + 2;
  if (r.tag) bodyH += tagHeight(size) + 1 + lh(cap) + (r.say ? lh(cap) : 0) + 1;
  else if (r.seeText) bodyH += f.page.pen.wrap(r.seeText, bw, cap, 3).length * lh(cap) + 1;
  const labelH = first ? 2 * lh(cap) : 0;
  const rowH = Math.max(bodyH, first ? co + LABEL_GAP + labelH : 0, 14) + PAD;
  const sides: ('L' | 'R')[] = codes.length > 1 ? ['L', 'R'] : [f.side];
  const shift = () => (first ? Math.max(0, ...sides.map((s) => f.codeY(s, f.y) - f.y)) : 0);
  let lift = shift();
  if (f.y + lift + rowH > contentBottom(f.g)) {
    f.next();
    lift = 0;
  }
  const top = f.y + lift;
  const page = f.page;
  codes.forEach((c, i) => {
    const side = sides[i] ?? 'L';
    const x = side === 'L' ? g.x + BRACKET : g.x + g.w - co - BRACKET;
    putCode(page, c.drawing, x, top, area);
    f.noteCode(side, top + co + BRACKET);
    page.para(c.label, x, top + co + LABEL_GAP, co, cap, 2);
  });
  if (codes.length === 1) f.side = f.side === 'L' ? 'R' : 'L';
  let y = top;
  if (r.disc) {
    page.rect({ x: bx, y, w: DISC, h: DISC }, { fill: meta.accent, r: DISC / 2 });
    const ds = typeStyle('action', size, readableOn(meta.accent));
    page.text(r.disc, bx, y + (DISC - lh(ds)) / 2, ds, 'center', DISC);
  }
  const tx = bx + (r.disc ? DISC + 2 : 0);
  page.text(r.title, tx, y + (DISC - lh(head)) / 2, head);
  if (r.tick) {
    const tb = { x: bx + bw - TICK, y: y, w: TICK, h: TICK };
    page.rect(tb, { stroke: COLORS.ink, w: pt(0.75), r: 1 });
    page.text(PACK_COPY.trainer, tb.x - 2, y + (TICK - lh(cap)) / 2, cap, 'right', 0);
  }
  y += Math.max(DISC, lh(head)) + 2;
  if (r.doText) {
    if (r.icon) page.icon(r.icon, bx, y, 4.5, COLORS.ink);
    y += page.para(r.doText, bx + 7, y, doW, body, 3) + 2;
  }
  if (r.tag) {
    const w = Math.min(bw, 80);
    y += tagBox(page, { ...r.tag, tone: r.tone ?? 'green' }, bx, y, w, size) + 1;
    const sound = r.sound ? `${PACK_COPY.sound}: ${r.sound}` : '';
    page.text(sound, bx, y, cap);
    y += lh(cap);
    if (r.say) page.text(`${PACK_COPY.say}: ${r.say}`, bx, y, cap);
  } else if (r.seeText) page.para(r.seeText, bx, y, bw, cap, 3);
  f.y = top + rowH;
}
