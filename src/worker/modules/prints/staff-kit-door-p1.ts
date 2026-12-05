import type { TrainingModuleId, TrainingSetup } from '../../../shared/contracts/scan-practice.ts';
import {
  GUIDE_SITUATION_COPY,
  KIT_COPY,
  ROLE_NAME,
  RULE_READ_LINE,
} from '../../../shared/copy/scan-practice.ts';
import { RULE } from '../../../shared/staff-training/rule.ts';
import { COLORS, type TextStyle } from './pdf-kit.ts';
import type { KitApproverRow } from './repo-staff-kit.ts';
import { CODE_BOX_MM, codeBox } from './staff-kit-code.ts';
import { type DoorRow, fill, KIT_PRINT_COPY } from './staff-kit-copy.ts';
import {
  contentBottom,
  cover,
  footer,
  type KitMeta,
  runningHead,
  section,
} from './staff-kit-furniture.ts';
import type { KitPage } from './staff-kit-model.ts';
import { verdictTag } from './staff-kit-tag.ts';
import { type Grid, pt, typeStyle } from './staff-kit-tokens.ts';

/** Everything the Door guide prints, already resolved from the session and the org. */
export interface DoorInput {
  meta: KitMeta;
  templates: KitTemplateChip[];
  anyPass: boolean;
  doorRows: DoorRow[];
  approvers: KitApproverRow[];
  modules: TrainingModuleId[];
  setup: Pick<TrainingSetup, 'roles' | 'houseRules' | 'contacts'>;
}

/** A template the door accepts, with the pass's own colours when it sets them. */
export interface KitTemplateChip {
  name: string;
  bg?: string;
  fg?: string;
}

export const MINI = { w: 40.64, h: 25.4 };
const MINI_MAX = 4;
const PER_ROW = 4;

const semi = (st: TextStyle): TextStyle => ({ ...st, font: 'semibold' });

function mini(page: KitPage, x: number, y: number, org: string, t: KitTemplateChip): void {
  const ink = t.fg ?? COLORS.ink;
  page.rect(
    { x, y, w: MINI.w, h: MINI.h },
    t.bg ? { fill: t.bg, r: 2 } : { fill: COLORS.wash, stroke: COLORS.ink, w: pt(0.75), r: 2 },
  );
  const tw = MINI.w - 6 - CODE_BOX_MM - 2;
  let o = { ...semi(typeStyle('caption')), color: ink };
  let orgLines = page.pen.wrap(org, tw, o, 2);
  while (orgLines.some((l) => l.endsWith('…')) && o.size > pt(6)) {
    o = { ...o, size: o.size - pt(0.5) };
    orgLines = page.pen.wrap(org, tw, o, 2);
  }
  const ol = page.pen.lineHeight(o);
  for (const [i, l] of orgLines.entries()) page.text(l, x + 3, y + 3 + i * ol, o);
  const n = { ...semi(typeStyle('body')), size: pt(9.5), lh: 1.15, color: ink };
  const lh = page.pen.lineHeight(n);
  const room = Math.max(1, Math.floor((MINI.h - 6 - orgLines.length * ol) / lh));
  const lines = page.pen.wrap(t.name, tw, n, Math.min(3, room));
  for (const [i, l] of lines.entries())
    page.text(l, x + 3, y + MINI.h - 3 - (lines.length - i) * lh, n);
  codeBox(
    page,
    x + MINI.w - 3 - CODE_BOX_MM,
    y + (MINI.h - CODE_BOX_MM - pt(10)) / 2,
    CODE_BOX_MM,
    ink,
  );
}

function pill(
  page: KitPage,
  x: number,
  y: number,
  label: string,
  icon: string,
  dashed: boolean,
  size: KitMeta['size'],
): number {
  const st = semi(typeStyle('caption', size));
  const h = pt(22);
  const ic = pt(12);
  const w = pt(8) + ic + pt(4) + page.pen.measure(label, st) + pt(8) + (dashed ? ic + pt(4) : 0);
  page.rect(
    { x, y, w, h },
    {
      stroke: COLORS.ink,
      w: pt(0.75),
      r: h / 2,
      ...(dashed ? { dash: [pt(3), pt(2)] as [number, number] } : {}),
    },
  );
  page.icon(icon, x + pt(8), y + (h - ic) / 2, ic, COLORS.ink);
  page.text(label, x + pt(8) + ic + pt(4), y + (h - page.pen.lineHeight(st)) / 2, st);
  if (dashed) page.icon('ban', x + w - pt(8) - ic, y + (h - ic) / 2, ic, COLORS.ink);
  return w;
}

function accept(page: KitPage, g: Grid, d: DoorInput, y0: number): number {
  const size = d.meta.size;
  let y = section(page, g, y0, KIT_COPY.weAccept, size);
  const names =
    d.anyPass || d.templates.length === 0
      ? [{ name: fill(KIT_PRINT_COPY.anyPassFrom, d.meta.orgName, 'org') }]
      : d.templates.slice(0, MINI_MAX);
  const gap = (g.w - PER_ROW * MINI.w) / (PER_ROW - 1);
  names.forEach((n, i) => {
    const x = g.x + (i % PER_ROW) * (MINI.w + gap);
    const ry = y + Math.floor(i / PER_ROW) * (MINI.h + pt(8));
    mini(page, x, ry, d.meta.orgName, n);
  });
  y += Math.ceil(names.length / PER_ROW) * (MINI.h + pt(8));
  const more = d.templates.length - names.length;
  const body = typeStyle('body', size);
  if (!d.anyPass && more > 0) {
    const cap = typeStyle('caption', size);
    const rest = `${fill(KIT_PRINT_COPY.more, more)}: ${d.templates
      .slice(MINI_MAX)
      .map((t) => t.name)
      .join(', ')}`;
    y += page.para(rest, g.x, y - pt(4), g.w, cap, 2);
  }
  page.text(KIT_PRINT_COPY.showsCode, g.x, y, semi(body));
  y += page.pen.lineHeight(body) + pt(4);
  let x = g.x;
  const ph = pt(22);
  for (const f of KIT_PRINT_COPY.forms) {
    x += pill(page, x, y, f.label, f.icon, false, size) + pt(6);
  }
  pill(page, x, y, KIT_PRINT_COPY.emailForm.label, KIT_PRINT_COPY.emailForm.icon, true, size);
  y += ph + pt(6);
  const e = GUIDE_SITUATION_COPY.email_no_code;
  y += page.para(`${e.title}. ${e.body}`, g.x, y, g.w, body, 2);
  return y + pt(12);
}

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

function ask(page: KitPage, g: Grid, d: DoorInput, y0: number): number {
  const size = d.meta.size;
  let y = section(page, g, y0, KIT_COPY.whoToAsk, size);
  const body = typeStyle('body', size);
  const shown = d.approvers.slice(0, 4);
  const rh = pt(15);
  shown.forEach((a, i) => {
    const x = g.colX((i % 2) * 6);
    const ry = y + Math.floor(i / 2) * rh;
    page.text(a.name, x, ry, semi(body));
    page.text(ROLE_NAME[a.role === 'desk' ? 'desk' : 'manager'], x, ry, body, 'right', g.span(6));
  });
  y += Math.ceil(shown.length / 2) * rh;
  if (d.approvers.length > shown.length) {
    page.text(
      fill(KIT_PRINT_COPY.more, d.approvers.length - shown.length),
      g.x,
      y,
      typeStyle('caption', size),
    );
    y += page.pen.lineHeight(typeStyle('caption', size));
  }
  y += pt(6);
  const w = g.span(4);
  // Names are printed when they are known; write-in lines only stand in for them when they are not.
  if (!d.approvers.some((a) => a.role === 'manager')) {
    blank(page, g.colX(0), y, KIT_COPY.managerTonight, w, size);
    blank(page, g.colX(4), y, KIT_COPY.secondManager, w, size);
    blank(page, g.colX(8), y, KIT_COPY.reachBy, w, size);
  } else blank(page, g.colX(0), y, KIT_COPY.reachBy, w, size);
  return y + page.pen.lineHeight(body) + pt(6);
}

/** Door guide page 1: who the door lets in, the rule, this door's settings and who to ask. Returns the y it ends at. */
export function doorPage1(page: KitPage, g: Grid, d: DoorInput, total: number): number {
  let y = runningHead(page, g, d.meta);
  y = cover(page, g, d.meta, y);
  y = accept(page, g, d, y);
  y = rule(page, g, d.meta.size, y);
  y = door(page, g, d, y);
  // The call lines take what the "who to ask" block leaves: three at most; none when the page is full.
  const scratch = new (page.constructor as typeof KitPage)(page.pen, page.size);
  const askH = ask(scratch, g, d, 0);
  const h = pt(d.meta.size === 'large' ? 24 : 20);
  const head = calls(scratch, g, d.meta.size, 0, 0);
  const lines = Math.max(0, Math.min(3, Math.floor((contentBottom(g) - y - head - askH) / h)));
  if (lines > 0) y = calls(page, g, d.meta.size, y, lines);
  y = ask(page, g, d, y);
  footer(page, g, d.meta, 1, total);
  return y;
}
