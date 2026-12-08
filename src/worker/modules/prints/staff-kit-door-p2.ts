import type { TrainingModuleId } from '../../../shared/contracts/scan-practice.ts';
import {
  DECIDER_COPY,
  GUEST_SENTENCES,
  GUIDE_SITUATION_COPY,
  KIT_COPY,
} from '../../../shared/copy/scan-practice.ts';
import { MODULE_COPY } from '../../../shared/copy/scan-practice-modules.ts';
import { MODULE_BY_ID, MODULE_GROUP, MODULES } from '../../../shared/staff-training/modules.ts';
import {
  type ReasonKey,
  RULE,
  type RuleRow,
  type RuleTone,
  reasonTone,
} from '../../../shared/staff-training/rule.ts';
import {
  DECIDER_IDS,
  GUEST_SENTENCE_IDS,
  GUIDE_SITUATION_ICONS,
  GUIDE_SITUATION_IDS,
} from '../../../shared/staff-training/situations.ts';
import { COLORS, type TextStyle } from './pdf-kit.ts';
import { fill, KIT_PRINT_COPY } from './staff-kit-copy.ts';
import type { DoorInput } from './staff-kit-door-p1.ts';
import { contentBottom, footer, pageTitle, section } from './staff-kit-furniture.ts';
import type { KitPage } from './staff-kit-model.ts';
import { verdictShape } from './staff-kit-tag.ts';
import { type Grid, pt, typeStyle } from './staff-kit-tokens.ts';

const semi = (st: TextStyle): TextStyle => ({ ...st, font: 'semibold' });

interface Situation {
  title: string;
  body: string;
  icon: string;
}

/** The four situations every door prints first, whatever its modules. */
const CORE_SITUATIONS = ['no_phone', 'wont_scan', 'email_no_code', 'voided'] as const;

/** Every situation once by title, in rank: the core four, the modules' (module order, the Other group apart), the other generic ones, then the Other group. A cut drops from the end. */
export function situationRows(
  modules: readonly TrainingModuleId[],
  codes?: DoorInput['codes'],
): Situation[] {
  const generic = (id: (typeof GUIDE_SITUATION_IDS)[number]): Situation => {
    const typed = id === 'wont_scan' && codes?.includes('typed');
    const body = typed ? KIT_PRINT_COPY.wontScanTyped : GUIDE_SITUATION_COPY[id].body;
    return { ...GUIDE_SITUATION_COPY[id], body, icon: GUIDE_SITUATION_ICONS[id] };
  };
  const inOrder = MODULES.map((m) => m.id).filter((id) => modules.includes(id));
  const ofModules = (other: boolean): Situation[] =>
    inOrder.flatMap((m) => {
      const guide = MODULE_COPY[m].guide;
      const icon = MODULE_BY_ID[m].guideIcon;
      return guide && icon && (MODULE_GROUP[m] === 'other') === other ? [{ ...guide, icon }] : [];
    });
  const rows = [
    ...CORE_SITUATIONS.map(generic),
    ...ofModules(false),
    ...GUIDE_SITUATION_IDS.filter(
      (id) =>
        !(CORE_SITUATIONS as readonly string[]).includes(id) &&
        // The tags module has its own lost-tag row.
        !(id === 'lost_tag' && modules.includes('tags')),
    ).map(generic),
    ...ofModules(true),
  ];
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(r.title) && seen.add(r.title));
}

/** The first `n` by rank, in rank order, and the titles left out. */
export function pickSituations(
  all: Situation[],
  n: number,
): { rows: Situation[]; dropped: string[] } {
  return { rows: all.slice(0, n), dropped: all.slice(n).map((r) => r.title) };
}

function situationBlock(
  page: KitPage,
  g: Grid,
  rows: Situation[],
  size: DoorInput['meta']['size'],
  y0: number,
  heights: number[],
): number {
  const body = typeStyle('body', size);
  const ic = pt(size === 'large' ? 18 : 16);
  const w = g.span(6);
  rows.forEach((r, i) => {
    const x = g.colX((i % 2) * 6);
    const y = y0 + heights.slice(0, Math.floor(i / 2)).reduce((a, b) => a + b, 0);
    page.icon(r.icon, x, y + pt(1), ic, COLORS.ink);
    const tx = x + ic + pt(8);
    page.text(page.pen.wrap(r.title, w - ic - pt(8), semi(body), 1)[0] ?? '', tx, y, semi(body));
    page.para(r.body, tx, y + page.pen.lineHeight(body), w - ic - pt(8), body, 2);
  });
  return y0 + heights.reduce((a, b) => a + b, 0);
}

type Mark = { tone: RuleTone; shape: RuleRow['shape'] };

/** The tone of a reason as the app classifies it (`contracts/scan-reasons.ts`), with that tone's rule shape. */
const markOf = (reason: ReasonKey): Mark => {
  const tone = reasonTone(reason);
  return { tone, shape: RULE.find((r) => r.tone === tone)?.shape ?? 'rounded-square' };
};

/** Door, desk and manager decide a heads-up; red is refused; grey is the client's own hold. */
export const DECIDER_TONE: Record<(typeof DECIDER_IDS)[number], Mark> = {
  door: markOf('needs_approval'),
  desk: markOf('needs_approval'),
  manager: markOf('needs_approval'),
  red: markOf('not_accepted'),
  grey: markOf('network'),
};
const SENTENCE_TONE: Record<
  (typeof GUEST_SENTENCE_IDS)[number],
  { tone: RuleTone; shape: RuleRow['shape'] }
> = {
  red: DECIDER_TONE.red,
  grey: DECIDER_TONE.grey,
  waiting: DECIDER_TONE.manager,
};

function shapeList(
  page: KitPage,
  x: number,
  w: number,
  y0: number,
  items: { text: string; tone: RuleTone; shape: RuleRow['shape'] }[],
  size: DoorInput['meta']['size'],
): number {
  const body = typeStyle('body', size);
  const s = pt(16);
  let y = y0;
  for (const it of items) {
    verdictShape(page, it.shape, it.tone, x, y + pt(1), s);
    const h = page.para(it.text, x + s + pt(8), y, w - s - pt(8), body, 2);
    y += Math.max(h, s) + pt(6);
  }
  return y;
}

function bullets(page: KitPage, g: Grid, d: DoorInput, y0: number): number {
  const body = typeStyle('body', d.meta.size);
  let y = section(page, g, y0, KIT_COPY.houseRules, d.meta.size);
  for (const t of d.setup.houseRules) {
    page.text('•', g.x, y, body);
    y += page.para(t, g.x + pt(10), y, g.w - pt(10), body, 2) + pt(2);
  }
  return y + pt(8);
}

/** Contacts in two columns when each fits one line of a half column; otherwise one per row, up to two lines. */
function contacts(page: KitPage, g: Grid, d: DoorInput, y0: number): number {
  const size = d.meta.size;
  const body = typeStyle('body', size);
  const lh = page.pen.lineHeight(body);
  let y = section(page, g, y0, KIT_COPY.contacts, size);
  const two = d.setup.contacts.every((c) => page.pen.measure(c, body) <= g.span(6));
  if (two) {
    d.setup.contacts.forEach((c, i) => {
      page.text(c, g.colX((i % 2) * 6), y + Math.floor(i / 2) * lh, body);
    });
    return y + Math.ceil(d.setup.contacts.length / 2) * lh;
  }
  for (const c of d.setup.contacts) y += page.para(c, g.x, y, g.w, body, 2);
  return y;
}

/** Door guide page 2: situations, who decides, what to say, house rules and contacts. */
export function doorPage2(
  page: KitPage,
  g: Grid,
  d: DoorInput,
  total: number,
  scratchPage: () => KitPage,
): number {
  const size = d.meta.size;
  const body = typeStyle('body', size);
  let y = pageTitle(page, g, d.meta, g.y, KIT_COPY.eyebrow);

  const deciders = DECIDER_IDS.filter((id) => id !== 'desk' || d.setup.roles.includes('desk')).map(
    (id) => ({
      text: DECIDER_COPY[id],
      ...DECIDER_TONE[id],
    }),
  );
  const says = GUEST_SENTENCE_IDS.map((id) => ({
    text: GUEST_SENTENCES[id],
    ...SENTENCE_TONE[id],
  }));
  const half = { ...g, w: g.span(6) };
  const right = { ...g, x: g.colX(6), w: g.span(6) };

  // Measure everything below the situations on a scratch page so the rows get what is left.
  const scratch = scratchPage();
  let low = section(scratch, half, 0, KIT_PRINT_COPY.whoDecides, size);
  const lowL = shapeList(scratch, g.x, g.span(6), low, deciders, size);
  const lowR = shapeList(scratch, g.colX(6), g.span(6), low, says, size);
  low = Math.max(lowL, lowR) + pt(10);
  if (d.setup.houseRules.length > 0) low = bullets(scratch, g, d, low);
  if (d.setup.contacts.length > 0) low = contacts(scratch, g, d, low);

  const sectionH = page.pen.lineHeight(typeStyle('eyebrow', size)) + pt(9);
  const cap = typeStyle('caption', size);
  const all = situationRows(d.modules, d.codes);
  const capN = Math.min(all.length, size === 'large' ? 16 : 20);
  // A pair of rows needs a title line and as many body lines as the longer body wraps to (two at most).
  const textW = g.span(6) - pt(size === 'large' ? 18 : 16) - pt(8);
  const lineH = page.pen.lineHeight(body);
  const pairHeights = (list: Situation[]): number[] =>
    Array.from({ length: Math.ceil(list.length / 2) }, (_, p) => {
      const lines = list
        .slice(p * 2, p * 2 + 2)
        .map((r) => Math.min(2, page.pen.wrap(r.body, textW, body, 2).length));
      return lineH * (1 + Math.max(...lines)) + pt(4);
    });
  const sum = (a: number[]) => a.reduce((x, y2) => x + y2, 0);
  const avail = (more: boolean) =>
    contentBottom(g) - y - sectionH - low - pt(12) - (more ? lineH * 2 : 0);
  let n = capN;
  while (n > 0 && sum(pairHeights(all.slice(0, n))) > avail(n < all.length)) n--;
  const { rows, dropped } = pickSituations(all, n);
  const base = pairHeights(rows);
  const bonus = rows.length
    ? Math.min(pt(10), Math.max(0, avail(dropped.length > 0) - sum(base)) / base.length)
    : 0;
  const heights = base.map((h) => h + bonus);

  y = section(page, g, y, KIT_COPY.situations, size);
  y = situationBlock(page, g, rows, size, y, heights);
  if (dropped.length > 0)
    y += page.para(
      `${fill(KIT_PRINT_COPY.more, dropped.length)}: ${dropped.join(', ')}`,
      g.x,
      y,
      g.w,
      cap,
      2,
    );
  y += pt(12);

  const top = y;
  const sy = section(page, half, top, KIT_PRINT_COPY.whoDecides, size);
  section(page, right, top, KIT_PRINT_COPY.sayThis, size);
  const yl = shapeList(page, g.x, g.span(6), sy, deciders, size);
  const yr = shapeList(page, g.colX(6), g.span(6), sy, says, size);
  y = Math.max(yl, yr) + pt(10);
  if (d.setup.houseRules.length > 0) y = bullets(page, g, d, y);
  if (d.setup.contacts.length > 0) y = contacts(page, g, d, y);
  footer(page, g, d.meta, 2, total);
  return y;
}
