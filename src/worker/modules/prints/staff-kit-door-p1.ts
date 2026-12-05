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
import type { KitForm } from './staff-kit-forms.ts';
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
  /** The forms the accepted templates come in under the channel policy. */
  forms: readonly KitForm[];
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

const FLOOR = pt(7.5);
const NAME_LINES = 4;

interface OrgFit {
  st: TextStyle;
  lines: string[];
}

/** The org name on a card: one line, then two, shrinking to the 7.5 pt floor; three lines at the floor; the ellipsis only past that. */
export function orgFit(pen: KitPage['pen'], org: string, w: number): OrgFit {
  const base = semi(typeStyle('caption'));
  for (const max of [1, 2]) {
    for (let size = base.size; size >= FLOOR - 0.001; size -= pt(0.5)) {
      const st = { ...base, size: Math.max(size, FLOOR) };
      const lines = pen.wrap(org, w, st, max);
      if (!lines.some((l) => l.endsWith('…'))) return { st, lines };
    }
  }
  const st = { ...base, size: FLOOR };
  return { st, lines: pen.wrap(org, w, st, 3) };
}

const nameStyle = (): TextStyle => ({ ...semi(typeStyle('body')), size: pt(9.5), lh: 1.15 });
/** The org name runs the card's width; the pass name sits beside the code box below it. */
const ORG_W = MINI.w - 6;
const TEXT_W = MINI.w - 6 - CODE_BOX_MM - 2;
const GAP = pt(2);

/** The card height every card in the row shares: the standard card, grown when a name needs it. */
function miniHeight(page: KitPage, org: OrgFit, names: KitTemplateChip[]): number {
  const n = nameStyle();
  const lines = Math.max(...names.map((t) => page.pen.wrap(t.name, TEXT_W, n, NAME_LINES).length));
  const code = CODE_BOX_MM + pt(1.5) + page.pen.lineHeight(typeStyle('footer'));
  const orgH = org.lines.length * page.pen.lineHeight(org.st);
  return Math.max(MINI.h, 6 + orgH + GAP + Math.max(code, lines * page.pen.lineHeight(n)));
}

function mini(
  page: KitPage,
  x: number,
  y: number,
  h: number,
  org: OrgFit,
  t: KitTemplateChip,
): void {
  const ink = t.fg ?? COLORS.ink;
  page.rect(
    { x, y, w: MINI.w, h },
    t.bg ? { fill: t.bg, r: 2 } : { fill: COLORS.wash, stroke: COLORS.ink, w: pt(0.75), r: 2 },
  );
  const o = { ...org.st, color: ink };
  const ol = page.pen.lineHeight(o);
  for (const [i, l] of org.lines.entries()) page.text(l, x + 3, y + 3 + i * ol, o);
  const top = y + 3 + org.lines.length * ol + GAP;
  const n = { ...nameStyle(), color: ink };
  const lh = page.pen.lineHeight(n);
  const room = Math.max(1, Math.floor((y + h - 3 - top) / lh));
  const lines = page.pen.wrap(t.name, TEXT_W, n, Math.min(NAME_LINES, room));
  for (const [i, l] of lines.entries()) page.text(l, x + 3, y + h - 3 - (lines.length - i) * lh, n);
  codeBox(page, x + MINI.w - 3 - CODE_BOX_MM, top, CODE_BOX_MM, ink);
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
  const org = orgFit(page.pen, d.meta.orgName, ORG_W);
  const h = miniHeight(page, org, names);
  names.forEach((n, i) => {
    const x = g.x + (i % PER_ROW) * (MINI.w + gap);
    const ry = y + Math.floor(i / PER_ROW) * (h + pt(8));
    mini(page, x, ry, h, org, n);
  });
  y += Math.ceil(names.length / PER_ROW) * (h + pt(8));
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
  for (const f of KIT_PRINT_COPY.forms.filter((f) => d.forms.includes(f.id))) {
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
  // Names are printed when they are known; write-in lines only stand in for them when they are not.
  if (!d.approvers.some((a) => a.role === 'manager')) {
    blank(page, g.colX(0), y, KIT_COPY.managerTonight, bw, size);
    blank(page, g.colX(4), y, KIT_COPY.secondManager, bw, size);
    blank(page, g.colX(8), y, KIT_COPY.reachBy, bw, size);
  } else blank(page, g.colX(0), y, KIT_COPY.reachBy, bw, size);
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
  y = accept(page, g, d, y);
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
