import type { TrainingRole } from '../../../shared/contracts/scan-practice-ids.ts';
import { KIT_COPY, RULE_COPY } from '../../../shared/copy/scan-practice.ts';
import { ROLE_NAME, ROLE_RULE_COPY } from '../../../shared/copy/scan-practice-cards.ts';
import { RULE, type RuleTone } from '../../../shared/staff-training/rule.ts';
import { COLORS } from './pdf-kit.ts';
import { greenlit } from './staff-kit-fb-greenlight.ts';
import { fitLine, readableOn } from './staff-kit-furniture.ts';
import { logoTile } from './staff-kit-image.ts';
import type { KitPage } from './staff-kit-model.ts';
import { verdictWords } from './staff-kit-practice-copy.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { fillWith } from './staff-kit-practice-parts.ts';
import { sayVerdicts } from './staff-kit-practice-verdicts.ts';
import { verdictShape } from './staff-kit-tag.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/** The Lobby is the guest-facing screen; the shared role names still say Kiosk. */
export const roleName = (role: TrainingRole): string =>
  role === 'kiosk' ? 'Lobby' : ROLE_NAME[role];

export const BAND_H = 13;
const SHAPE = 5.6;

export interface Col {
  x: number;
  y: number;
  w: number;
}

/** The header band of the left half: wash, logo, org name and the role in an outlined pill, over an accent rule. */
export function band(f: Flow, role: TrainingRole, x: number, y: number, w: number, pad: number) {
  const p = f.page;
  const acc = f.meta.accent;
  p.rect({ x, y, w, h: BAND_H }, { fill: COLORS.wash });
  p.line(x, y + BAND_H, x + w, y + BAND_H, acc, pt(2));
  const lt = 5.4;
  const mid = y + BAND_H - 1.4 - lt / 2;
  logoTile(p, { x: x + pad, y: mid - lt / 2, w: lt, h: lt }, f.meta, readableOn(acc));
  const pill = { ...typeStyle('eyebrow'), color: COLORS.ink };
  const label = roleName(role).toUpperCase();
  const pw = p.pen.measure(label, pill) + 4;
  const px = x + w - pad - pw;
  p.rect({ x: px, y: mid - 2.6, w: pw, h: 5.2 }, { stroke: COLORS.ink, w: pt(1), r: 1.2 });
  p.text(label, px, mid - p.pen.lineHeight(pill) / 2, pill, 'center', pw);
  const nx = x + pad + lt + 2;
  const fit = fitLine(
    p.pen,
    f.meta.orgName,
    px - nx - 2,
    typeStyle('action', f.meta.size),
    pt(6.5),
  );
  p.text(fit.text, nx, mid - p.pen.lineHeight(fit.st) / 2, fit.st);
}

/** Verdict headings of one colour that fit on one line, joined by a dot. */
function examples(f: Flow, input: PracticeInput, tone: RuleTone, w: number): string {
  const template = input.templates[0]?.name ?? 'Pass';
  const st = typeStyle('caption', f.meta.size);
  const heads =
    tone === 'green'
      ? [verdictWords({ tone: 'green', word: 'checkedIn' }, { template }).head]
      : sayVerdicts(tone, input.door.modules, template, input.door.offline).map((v) =>
          greenlit(v.words.head),
        );
  let line = '';
  for (const h of heads) {
    const next = line ? `${line} · ${h}` : h;
    if (f.page.pen.measure(next, st) > w) break;
    line = next;
  }
  return line;
}

interface RuleLine {
  shape: (typeof RULE)[number];
  head: string;
  action: string;
  sub: string;
}

function ruleLines(f: Flow, input: PracticeInput, role: TrainingRole, tw: number): RuleLine[] {
  return RULE.map((r) => ({
    shape: r,
    head: RULE_COPY[r.id].heading,
    action: greenlit(
      role === 'scanner'
        ? RULE_COPY[r.id].action
        : fillWith(ROLE_RULE_COPY[role][r.id], { name: 'Sam' }),
    ),
    sub: examples(f, input, r.tone, tw),
  }));
}

/** The four rules, each a shape, the colour's heading, what to do and its common lines; they share `h` evenly. */
export function rules(f: Flow, input: PracticeInput, role: TrainingRole, c: Col, h: number): void {
  const p = f.page;
  const size = f.meta.size;
  const head = { ...typeStyle('body', size), font: 'semibold' as const };
  const act = { ...typeStyle('caption', size), font: 'semibold' as const };
  const sub = { ...typeStyle('caption', size), color: COLORS.muted };
  const tx = c.x + SHAPE + 3;
  const tw = c.w - SHAPE - 3;
  const full = ruleLines(f, input, role, tw);
  const heights = (ls: RuleLine[]) =>
    ls.map(
      (l) =>
        p.pen.lineHeight(head) +
        p.pen.wrap(l.action, tw, act).length * p.pen.lineHeight(act) +
        (l.sub ? p.pen.lineHeight(sub) : 0),
    );
  const fits = (hs: number[]) => hs.reduce((a, b) => a + b, 0) + 1.6 * hs.length <= h;
  // Long role actions drop the example lines before they run into the contacts below.
  const lines = fits(heights(full)) ? full : full.map((l) => ({ ...l, sub: '' }));
  const hs = heights(lines);
  const pad = Math.max(0.8, (h - hs.reduce((a, b) => a + b, 0)) / lines.length / 2);
  let y = c.y;
  lines.forEach((l, i) => {
    const rh = (hs[i] ?? 0) + 2 * pad;
    const ty = y + pad;
    verdictShape(p, l.shape.shape, l.shape.tone, c.x, y + (rh - SHAPE) / 2, SHAPE);
    p.text(l.head, tx, ty, head);
    let ly = ty + p.pen.lineHeight(head);
    ly += p.para(l.action, tx, ly, tw, act);
    if (l.sub) p.text(l.sub, tx, ly, sub);
    y += rh;
    if (i < lines.length - 1) p.line(c.x, y, c.x + c.w, y, COLORS.hair, pt(0.75));
  });
}

/** Manager tonight and Reach by: a label, then the name on its line or a line to write on. */
export function contacts(f: Flow, input: PracticeInput, c: Col): number {
  const p = f.page;
  const lab = { ...typeStyle('body', f.meta.size), font: 'semibold' as const };
  const val = typeStyle('body', f.meta.size);
  const lh = p.pen.lineHeight(lab);
  const mgr = input.door.approvers.find((a) => a.role === 'manager')?.name ?? '';
  const reach = input.door.setup.contacts[0] ?? '';
  const rows = [
    ['shield-check', KIT_COPY.managerTonight, mgr],
    ['radio', KIT_COPY.reachBy, reach],
  ] as const;
  let y = c.y;
  for (const [icon, label, value] of rows) {
    p.icon(icon, c.x, y + (lh - 3.6) / 2, 3.6, COLORS.ink);
    const lx = c.x + 5.4;
    const vx = lx + p.pen.measure(label, lab) + 2.5;
    p.text(label, lx, y, lab);
    p.line(vx, y + lh, c.x + c.w, y + lh, COLORS.ink, pt(0.75));
    if (value) {
      const fit = fitLine(p.pen, value, c.x + c.w - vx - 0.5, val, pt(6));
      p.text(fit.text, vx + 0.5, y, fit.st);
    }
    y += lh + 3.2;
  }
  return y - c.y;
}

/** The height `contacts` takes. */
export const contactsHeight = (f: Flow): number =>
  2 * (f.page.pen.lineHeight(typeStyle('body', f.meta.size)) + 3.2);

/** A keycap: `⌘` drawn as a loop knot (the type has no glyph for it), the rest as text. Returns its width. */
export function keycap(p: KitPage, key: string, x: number, y: number, h: number): number {
  const st = { ...typeStyle('caption'), font: 'semibold' as const };
  const cmd = key.startsWith('⌘');
  const rest = cmd ? key.slice(1) : key;
  const g = h * 0.42;
  const w = (cmd ? g + 1 : 0) + p.pen.measure(rest, st) + 3;
  p.rect({ x, y, w, h }, { stroke: COLORS.ink, w: pt(1), r: 1 });
  let tx = x + 1.5;
  if (cmd) {
    const cy = y + h / 2;
    const s = g / 3;
    const l = tx + s;
    const t = cy - s / 2;
    p.rect({ x: l, y: t, w: s, h: s }, { stroke: COLORS.ink, w: pt(0.75) });
    for (const [ox, oy] of [
      [l - s, t - s],
      [l + s, t - s],
      [l - s, t + s],
      [l + s, t + s],
    ] as const)
      p.rect({ x: ox, y: oy, w: s, h: s }, { stroke: COLORS.ink, w: pt(0.75), r: s / 2 });
    tx += g + 1;
  }
  p.text(rest, tx, y + (h - p.pen.lineHeight(st)) / 2, st);
  return w;
}
