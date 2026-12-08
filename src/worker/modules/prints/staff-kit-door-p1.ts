import type { TrainingModuleId, TrainingSetup } from '../../../shared/contracts/scan-practice.ts';
import { KIT_COPY, ROLE_NAME, RULE_READ_LINE } from '../../../shared/copy/scan-practice.ts';
import type { OfflineMode } from '../../../shared/scan-offline.ts';
import { RULE } from '../../../shared/staff-training/rule.ts';
import { COLORS, type TextStyle } from './pdf-kit.ts';
import {
  callManagerLine,
  type DoorRow,
  fill,
  type GreenlightMode,
  KIT_PRINT_COPY,
} from './staff-kit-copy.ts';
import { type WeAcceptInput, weAccept } from './staff-kit-door-accept.ts';
import {
  contentBottom,
  cover,
  footer,
  type KitMeta,
  runningHead,
  section,
} from './staff-kit-furniture.ts';
import type { KitApproverRow, KitPage } from './staff-kit-model.ts';
import { verdictTag } from './staff-kit-tag.ts';
import { type Grid, pt, typeStyle } from './staff-kit-tokens.ts';

/** Everything the Door guide prints, already resolved from the session and the org. */
export interface DoorInput extends WeAcceptInput {
  doorRows: DoorRow[];
  approvers: KitApproverRow[];
  modules: TrainingModuleId[];
  /** What the door does with no connection, from the session's own settings. */
  offline: OfflineMode;
  setup: Pick<TrainingSetup, 'roles' | 'houseRules' | 'contacts'>;
  /** How a Greenlight is given here; unset prints no Call manager line. */
  greenlight?: readonly GreenlightMode[];
}

const semi = (st: TextStyle): TextStyle => ({ ...st, font: 'semibold' });

function rule(page: KitPage, g: Grid, size: KitMeta['size'], y0: number): number {
  let y = section(page, g, y0, KIT_COPY.fourColours, size);
  const read = { ...typeStyle('heading', size) };
  page.text(RULE_READ_LINE, g.x, y, read);
  y += page.pen.lineHeight(read) + pt(6);
  for (let r = 0; r < 2; r++) {
    const used = [0, 1].map((c) => {
      const row = RULE[r * 2 + c];
      return row ? verdictTag(page, row, g.colX(c * 6), y, g.span(6), size) : 0;
    });
    y += Math.max(...used) + pt(8);
  }
  return y + pt(4);
}

function door(page: KitPage, g: Grid, d: DoorInput, y0: number): number {
  const size = d.meta.size;
  const y = section(page, g, y0, KIT_COPY.thisDoor, size);
  const body = typeStyle('body', size);
  const rh = pt(size === 'large' ? 20 : 17);
  d.doorRows.forEach((row, i) => {
    const x = g.colX((i % 2) * 6);
    const ry = y + Math.floor(i / 2) * rh;
    page.text(row.label, x, ry + (rh - page.pen.lineHeight(body)) / 2, body);
    page.text(
      row.value,
      x,
      ry + (rh - page.pen.lineHeight(body)) / 2,
      semi(body),
      'right',
      g.span(6),
    );
    page.line(x, ry + rh, x + g.span(6), ry + rh, COLORS.hair, pt(0.5));
  });
  return y + Math.ceil(d.doorRows.length / 2) * rh + pt(12);
}

function blank(
  page: KitPage,
  x: number,
  y: number,
  label: string,
  w: number,
  size: KitMeta['size'],
): void {
  const st = typeStyle('body', size);
  const lw = page.pen.measure(label, st) + pt(5);
  page.text(label, x, y, st);
  page.line(
    x + lw,
    y + page.pen.lineHeight(st),
    x + w,
    y + page.pen.lineHeight(st),
    COLORS.ink,
    pt(0.5),
  );
}

function calls(page: KitPage, g: Grid, size: KitMeta['size'], y0: number, lines: number): number {
  let y = section(page, g, y0, KIT_COPY.tonightsCalls, size);
  const h = pt(size === 'large' ? 24 : 20);
  for (let i = 0; i < lines; i++) {
    y += h;
    page.line(g.x, y, g.x + g.w, y, COLORS.ink, pt(0.5));
  }
  return y + pt(12);
}

/** Who to ask, with the first `k` approvers named and the rest counted. Names sit two to a row when each fits one line beside its role; otherwise one to a row, up to `nameLines` lines. */
function ask(page: KitPage, g: Grid, d: DoorInput, y0: number, k: number, nameLines = 2): number {
  const size = d.meta.size;
  let y = section(page, g, y0, KIT_COPY.whoToAsk, size);
  const body = typeStyle('body', size);
  const name = semi(body);
  const shown = d.approvers.slice(0, k).map((a) => {
    const role = ROLE_NAME[a.role === 'desk' ? 'desk' : 'manager'];
    return { name: a.name, role, rw: page.pen.measure(role, body) + pt(6) };
  });
  const two = shown.every((a) => page.pen.measure(a.name, name) <= g.span(6) - a.rw);
  const per = two ? 2 : 1;
  const w = two ? g.span(6) : g.w;
  for (let r = 0; r < shown.length; r += per) {
    let used = 0;
    for (const [c, a] of shown.slice(r, r + per).entries()) {
      const x = g.colX(c * 6);
      page.text(a.role, x, y, body, 'right', w);
      used = Math.max(used, page.para(a.name, x, y, w - a.rw, name, nameLines));
    }
    y += used + pt(3);
  }
  if (d.approvers.length > shown.length) {
    const cap = typeStyle('caption', size);
    page.text(fill(KIT_PRINT_COPY.more, d.approvers.length - shown.length), g.x, y, cap);
    y += page.pen.lineHeight(cap);
  }
  y += pt(6);
  const bw = g.span(4);
  const call = d.greenlight && d.greenlight.length > 0 ? callManagerLine() : null;
  // Names are printed when they are known; write-in lines only stand in for them when they are not.
  if (!d.approvers.some((a) => a.role === 'manager')) {
    blank(page, g.colX(0), y, KIT_COPY.managerTonight, bw, size);
    blank(page, g.colX(4), y, KIT_COPY.secondManager, bw, size);
    blank(page, g.colX(8), y, KIT_COPY.reachBy, bw, size);
    if (call) y += page.pen.lineHeight(body) + pt(6);
  } else blank(page, g.colX(0), y, KIT_COPY.reachBy, bw, size);
  // Beside "Reach by" when managers are named; on its own line under the write-in blanks.
  if (call) page.text(call, g.colX(5), y, body, 'right', g.span(7));
  return y + page.pen.lineHeight(body) + pt(6);
}

/** Door guide page 1: who the door lets in, the rule, this door's settings and who to ask. Returns the y it ends at. */
export function doorPage1(
  page: KitPage,
  g: Grid,
  d: DoorInput,
  total: number,
  scratchPage: () => KitPage,
): number {
  let y = runningHead(page, g, d.meta);
  y = cover(page, g, d.meta, y);
  y = weAccept(page, g, d, y);
  y = rule(page, g, d.meta.size, y);
  y = door(page, g, d, y);
  // "Who to ask" names as many approvers as the page holds (four at most) and counts the rest;
  // the call lines take what it leaves: three at most, none when the page is full.
  const room = contentBottom(g) - y;
  const fits = (k: number, lines: number) => ask(scratchPage(), g, d, 0, k, lines) <= room;
  const tries: [number, number][] = [
    [4, 2],
    [3, 2],
    [2, 2],
    [1, 2],
    [1, 1],
  ];
  const [k, nameLines] = tries.find(
    ([n, l]) => n <= Math.max(1, d.approvers.length) && fits(n, l),
  ) ?? [0, 1];
  const askH = ask(scratchPage(), g, d, 0, k, nameLines);
  const h = pt(d.meta.size === 'large' ? 24 : 20);
  const head = calls(scratchPage(), g, d.meta.size, 0, 0);
  const lines = Math.max(0, Math.min(3, Math.floor((room - head - askH) / h)));
  if (lines > 0) y = calls(page, g, d.meta.size, y, lines);
  y = ask(page, g, d, y, k, nameLines);
  footer(page, g, d.meta, 1, total);
  return y;
}
