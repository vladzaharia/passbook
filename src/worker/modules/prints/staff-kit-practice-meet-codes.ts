import { COLORS } from './pdf-kit.ts';
import { ruleColor } from './staff-kit-guide.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { factsOf } from './staff-kit-practice-facts.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { callout, coach } from './staff-kit-practice-meet-ui.ts';
import { TABLE_COPY, chip as titlePill } from './staff-kit-practice-table.ts';
import { runIn } from './staff-kit-shapes.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

type CodeRow = readonly [string, string, string, string];
const FR = [0.19, 0.26, 0.22, 0.33];
const GAP = pt(12);

function colX(f: Flow): { x: number; w: number }[] {
  const w = f.g.w - GAP * (FR.length - 1);
  let x = f.g.x;
  return FR.map((fr) => {
    const c = { x, w: w * fr };
    x += w * fr + GAP;
    return c;
  });
}

/** One code: icon over its name, how it looks, what you do (bold), then each failure as a bold head and its line. Returns the height; draws only when `draw`. */
function row(f: Flow, icon: string, r: CodeRow, y: number, draw: boolean): number {
  const p = f.page;
  const k = f.meta.size === 'large' ? 1.1 : 1;
  const name = { ...typeStyle('heading', f.meta.size), size: pt(14 * k), lh: 1.2 };
  const body = { ...typeStyle('body', f.meta.size), size: pt(11 * k) };
  const bold = { ...body, font: 'semibold' as const };
  const fail = { ...typeStyle('body', f.meta.size), size: pt(10 * k) };
  const failB = { ...fail, font: 'semibold' as const };
  const [c0, c1, c2, c3] = colX(f) as [
    { x: number; w: number },
    { x: number; w: number },
    { x: number; w: number },
    { x: number; w: number },
  ];
  const top = y + pt(10);
  const ic = pt(20 * k);
  if (draw) {
    p.icon(r[0] ? icon : 'scan-line', c0.x, top, ic, ruleColor(f.meta));
    p.para(r[0], c0.x, top + ic + pt(5), c0.w, name);
    p.para(r[1], c1.x, top, c1.w, body);
    p.para(r[2], c2.x, top, c2.w, bold);
  }
  const h0 = ic + pt(5) + p.pen.paraHeight(r[0], c0.w, name);
  const h1 = p.pen.paraHeight(r[1], c1.w, body);
  const h2 = p.pen.paraHeight(r[2], c2.w, bold);
  let h3 = 0;
  for (const l of r[3].split('\n')) {
    const [head = '', ...rest] = l.split(' · ');
    const t = rest.join(' · ');
    let hh: number;
    if (t) hh = runIn(p, `${head} ·`, t, c3.x, top + h3, c3.w, failB, fail, draw);
    else {
      hh = p.pen.paraHeight(l, c3.w, fail);
      if (draw) p.para(l, c3.x, top + h3, c3.w, fail);
    }
    h3 += hh + pt(3);
  }
  return Math.max(h0, h1, h2, h3) + pt(20);
}

/** The column heads in eyebrow type over a 1 pt ink rule. */
function head(f: Flow): void {
  const ey = typeStyle('eyebrow');
  const cols = colX(f).slice(1);
  let h = 0;
  MEET_COPY.codes.cols.forEach((t, i) => {
    const col = cols[i];
    if (!col) return;
    f.page.para(t, col.x, f.y, col.w, ey);
    h = Math.max(h, f.page.pen.paraHeight(t, col.w, ey));
  });
  f.y += h + pt(4);
  f.page.line(f.g.x, f.y, f.g.x + f.g.w, f.y, COLORS.ink, pt(1));
}

/** F. Codes at this door: every kind of code a guest may hold here, how it looks, what to do and how it fails. */
export function codesPage(f: Flow, input: PracticeInput): void {
  const facts = factsOf(input);
  const c = MEET_COPY.codes;
  const rows: [string, CodeRow][] = [
    ['wallet-cards', c.wallet],
    ...(facts.live ? [['scan-qr-code', c.live] as [string, CodeRow]] : []),
    ...(facts.trueTag ? [['radio', c.trueTag] as [string, CodeRow]] : []),
    ...(facts.basicTag ? [['tag', c.basic] as [string, CodeRow]] : []),
    ...(facts.quad ? [['rectangle-ellipsis', c.quad] as [string, CodeRow]] : []),
    ...(facts.print ? [['file-text', c.print] as [string, CodeRow]] : []),
  ];
  f.join(c.title, MEET_COPY.part.meet, pt(70) + row(f, 'wallet-cards', c.wallet, 0, false));
  titlePill(f, `${MEET_COPY.rehearsal} · 1 ${TABLE_COPY.minutes}`);
  const lead = { ...typeStyle('body', f.meta.size), font: 'semibold' as const, size: pt(12) };
  f.y += f.page.para(c.lead, f.g.x, f.y, f.g.w, lead) + pt(12);
  head(f);
  rows.forEach(([icon, r], i) => {
    const h = row(f, icon, r, 0, false);
    const before = f.page;
    f.need(h);
    if (f.page !== before) head(f);
    else if (i > 0) f.page.line(f.g.x, f.y, f.g.x + f.g.w, f.y, COLORS.hair, pt(0.75));
    row(f, icon, r, f.y, true);
    f.y += h;
  });
  f.y += pt(4);
  callout(f, 'yellow', c.sameHead, c.same);
  if (facts.trueTag || facts.basicTag) callout(f, 'grey', '', c.offline);
  coach(f, 'happy', facts.live ? MEET_COPY.coachCodes : MEET_COPY.coachCodesPlain);
}
