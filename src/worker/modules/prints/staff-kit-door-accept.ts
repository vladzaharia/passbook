import type { AcceptedCodeKind } from '../../../shared/contracts/accepted-codes.ts';
import { GUIDE_SITUATION_COPY, KIT_COPY } from '../../../shared/copy/scan-practice.ts';
import { COLORS, type TextStyle } from './pdf-kit.ts';
import { CODE_BOX_MM, codeBox } from './staff-kit-code.ts';
import { codeWords, fill, KIT_PRINT_COPY } from './staff-kit-copy.ts';
import { type KitMeta, section } from './staff-kit-furniture.ts';
import type { KitForm, KitPage } from './staff-kit-model.ts';
import { type Grid, pt, typeStyle } from './staff-kit-tokens.ts';

/** What the "We accept" block reads of the Door guide input. */
export interface WeAcceptInput {
  meta: KitMeta;
  templates: KitTemplateChip[];
  anyPass: boolean;
  /** The forms the accepted templates come in under the channel policy; empty when the door accepts none. */
  forms: readonly KitForm[];
  /** The code kinds the door accepts; the line is left out when unset. */
  codes?: readonly AcceptedCodeKind[];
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

/** "We accept": the accepted templates as small cards, then the forms they come in, Email last. */
export function weAccept(page: KitPage, g: Grid, d: WeAcceptInput, y0: number): number {
  const size = d.meta.size;
  let y = section(page, g, y0, KIT_COPY.weAccept, size);
  if (d.forms.length === 0) {
    const body = typeStyle('body', size);
    page.text(KIT_PRINT_COPY.noneAccepted, g.x, y, body);
    return y + page.pen.lineHeight(body) + pt(12);
  }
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
  if (d.codes && d.codes.length > 0)
    y += page.para(fill(KIT_PRINT_COPY.codes, codeWords(d.codes), 'kinds'), g.x, y, g.w, body, 2);
  const e = GUIDE_SITUATION_COPY.email_no_code;
  y += page.para(`${e.title}. ${e.body}`, g.x, y, g.w, body, 2);
  return y + pt(12);
}
