import type { PaperDrawing } from '../../../web/paper/drawing.ts';
import { COLORS } from './pdf-kit.ts';
import { contentBottom, readableOn } from './staff-kit-furniture.ts';
import { ruleColor, SPIKE_OUT, tickBox } from './staff-kit-guide.ts';
import { PACK_COPY, type TagWords } from './staff-kit-practice-copy.ts';
import {
  CODE_CLEAR,
  codeAreaMm,
  codeOuter,
  type Flow,
  putCode,
} from './staff-kit-practice-flow.ts';
import { tagBox, tagFit } from './staff-kit-tag.ts';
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
const TICK = pt(10);
/** The spike corners stand this far outside the box. */
const BRACKET = SPIKE_OUT;
const LABEL_GAP = BRACKET + 2;

/** One row of a list: the codes at the sides, the step in the middle. A row and its code never separate. */
export function row(f: Flow, r: RowSpec): void {
  const { g, meta } = f;
  const size = meta.size;
  const area = codeAreaMm(size, g.page.w > 250);
  const codes = r.codes ?? [];
  const first = codes[0];
  const co = first ? codeOuter(first.drawing, area).outer : 0;
  const colW = first ? co + (codes.length > 1 ? CODE_CLEAR + 0.5 : 2 * BRACKET + 4) : 0;
  const bw = g.w - colW * codes.length;
  const bx = g.x + colW * codes.length;
  const body = typeStyle('body', size);
  const cap = typeStyle('caption', size);
  const head = typeStyle('action', size);
  const lh = f.page.pen.lineHeight.bind(f.page.pen);
  const doW = bw - 7;
  const doLines = r.doText ? f.page.pen.wrap(r.doText, doW, body, 3).length : 0;
  let bodyH = Math.max(DISC, lh(head)) + 2;
  if (r.doText) bodyH += doLines * lh(body) + 2;
  const tagW = Math.min(bw, 80);
  if (r.tag) bodyH += tagFit(f.page, r.tag, tagW, size) + 1 + lh(cap) + (r.say ? lh(cap) : 0) + 1;
  else if (r.seeText) bodyH += f.page.pen.wrap(r.seeText, bw, cap, 3).length * lh(cap) + 1;
  const labelH = first ? 2 * lh(cap) : 0;
  const rowH = Math.max(bodyH, first ? co + LABEL_GAP + labelH : 0, 14) + PAD;
  let lift = first ? Math.max(0, f.codeY('L', f.y) - f.y) : 0;
  if (f.y + lift + rowH > contentBottom(f.g)) {
    f.next();
    lift = 0;
  }
  const top = f.y + lift;
  const page = f.page;
  codes.forEach((c, i) => {
    const x = g.x + BRACKET + i * colW;
    putCode(page, c.drawing, x, top, area, meta.accent);
    f.noteCode('L', top + co + BRACKET);
    page.para(c.label, x, top + co + LABEL_GAP, co, cap, 2);
  });
  let y = top;
  if (r.disc) {
    page.rect({ x: bx, y, w: DISC, h: DISC }, { fill: meta.accent, r: DISC / 2 });
    const ds = typeStyle('action', size, readableOn(meta.accent));
    page.text(r.disc, bx, y + (DISC - lh(ds)) / 2, ds, 'center', DISC);
  }
  const tx = bx + (r.disc ? DISC + 2 : 0);
  page.text(r.title, tx, y + (DISC - lh(head)) / 2, head);
  if (r.tick) {
    const tb = { x: g.x + g.w - TICK, y: y, w: TICK, h: TICK };
    tickBox(page, tb.x, tb.y, ruleColor(meta));
    page.text(PACK_COPY.trainer, tb.x - pt(4), y + (TICK - lh(cap)) / 2, cap, 'right', 0);
  }
  y += Math.max(DISC, lh(head)) + 2;
  if (r.doText) {
    if (r.icon) page.icon(r.icon, bx, y, 4.5, COLORS.ink);
    y += page.para(r.doText, bx + 7, y, doW, body, 3) + 2;
  }
  if (r.tag) {
    y += tagBox(page, { ...r.tag, tone: r.tone ?? 'green' }, bx, y, tagW, size) + 1;
    const sound = r.sound ? `${PACK_COPY.sound}: ${r.sound}` : '';
    page.text(sound, bx, y, cap);
    y += lh(cap);
    if (r.say) page.text(`${PACK_COPY.say}: ${r.say}`, bx, y, cap);
  } else if (r.seeText) page.para(r.seeText, bx, y, bw, cap, 3);
  f.y = top + rowH;
}
