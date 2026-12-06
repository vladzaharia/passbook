import {
  ROLE_CARD_ROW_IDS,
  type TrainingRole,
} from '../../../shared/contracts/scan-practice-ids.ts';
import { KIT_COPY } from '../../../shared/copy/scan-practice.ts';
import {
  POCKET_ROW_COPY,
  ROLE_CARD_COPY,
  ROLE_CARD_FOOT,
} from '../../../shared/copy/scan-practice-cards.ts';
import { PRESET_BY_ID } from '../../../shared/staff-training/presets.ts';
import { POCKET_ROWS, ROLE_CARD_ROW_ICONS } from '../../../shared/staff-training/situations.ts';
import { COLORS } from './pdf-kit.ts';
import { KIT_PRINT_COPY } from './staff-kit-copy.ts';
import { greenlit } from './staff-kit-fb-greenlight.ts';
import { BAND_H, band, contacts, contactsHeight, keycap, rules } from './staff-kit-fb-pocket.ts';
import { contentBottom, readableOn } from './staff-kit-furniture.ts';
import { ruleColor } from './staff-kit-guide.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { fillWith } from './staff-kit-practice-parts.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/** A 6 x 4 in piece, two to a Letter page, with crop marks and a fold tick. */
const PIECE = { w: 152.4, h: 101.6 };
const CROP = { off: 2, len: 4 };
const ROLES: readonly TrainingRole[] = ['scanner', 'desk', 'manager', 'kiosk'];
const PAD = 5;
const GAP = 3;

interface Line {
  icon: string;
  title: string;
  body: string;
}

/** Crop marks at the four corners, outside the piece. */
function cropMarks(f: Flow, x: number, y: number): void {
  const c = COLORS.ink;
  const w = pt(0.25);
  const { off, len } = CROP;
  for (const [cx, sx] of [
    [x, -1],
    [x + PIECE.w, 1],
  ] as const)
    for (const [cy, sy] of [
      [y, -1],
      [y + PIECE.h, 1],
    ] as const) {
      f.page.line(cx + sx * off, cy, cx + sx * (off + len), cy, c, w);
      f.page.line(cx, cy + sy * off, cx, cy + sy * (off + len), c, w);
    }
}

/** Dashed fold tick at the piece's middle, on both edges. */
function foldTicks(f: Flow, x: number, y: number): void {
  const mid = x + PIECE.w / 2;
  const c = ruleColor(f.meta);
  f.page.line(mid, y - CROP.off, mid, y - CROP.off - CROP.len, c, pt(0.5), [1, 1]);
  f.page.line(
    mid,
    y + PIECE.h + CROP.off,
    mid,
    y + PIECE.h + CROP.off + CROP.len,
    c,
    pt(0.5),
    [1, 1],
  );
}

/** Rows a role can show: no row whose words still hold a placeholder. */
function rowsFor(role: TrainingRole, input: PracticeInput): Line[] {
  const known = new Set<string>(['core', ...input.door.modules]);
  if (role === 'scanner') {
    return (PRESET_BY_ID[input.preset]?.pocketRows ?? [])
      .filter((id) => known.has(POCKET_ROWS[id].module))
      .map((id) => ({ icon: POCKET_ROWS[id].icon, ...POCKET_ROW_COPY[id] }));
  }
  const ids = Object.keys(ROLE_CARD_COPY) as (keyof typeof ROLE_CARD_COPY)[];
  const own = ids.filter((id) => id in ROLE_CARD_ROW_ICONS && roleOwns(role, id));
  return own.map((id) => ({ icon: ROLE_CARD_ROW_ICONS[id], ...ROLE_CARD_COPY[id] }));
}

const roleOwns = (role: TrainingRole, id: string): boolean =>
  role !== 'scanner' && (ROLE_CARD_ROW_IDS[role] as readonly string[]).includes(id);

const IF_COMES_UP = 'If it comes up';
const lobby = (t: string): string =>
  greenlit(t.replace(/\bKiosk\b/g, 'Lobby').replace(/\bkiosk\b/g, 'Lobby'));

/** The undo minutes of this door, from its "Undo" row. */
function undoMinutes(input: PracticeInput): string | null {
  const row = input.door.doorRows.find((r) => r.label === KIT_PRINT_COPY.doorRows.undo.label);
  return row?.value.match(/\d+/)?.[0] ?? null;
}

/** "We accept": a chip per template, accent on top, the pass colours in a tile, the name beside it. */
function accept(f: Flow, input: PracticeInput, x: number, y0: number, w: number): number {
  const p = f.page;
  const eb = { ...typeStyle('eyebrow'), color: COLORS.muted };
  const name = { ...typeStyle('caption', f.meta.size), font: 'semibold' as const };
  p.text(KIT_COPY.weAccept.toUpperCase(), x, y0, eb);
  let y = y0 + p.pen.lineHeight(eb) + 1.2;
  const cw = (w - 2) / 2;
  const ch = 7;
  input.templates.forEach((t, i) => {
    const cx = x + (i % 2) * (cw + 2);
    if (i > 0 && i % 2 === 0) y += ch + 1.6;
    p.rect(
      { x: cx, y, w: cw, h: ch },
      { fill: COLORS.white, stroke: COLORS.hair, w: pt(0.75), r: 1 },
    );
    p.line(cx + 0.4, y + pt(0.75), cx + cw - 0.4, y + pt(0.75), f.meta.accent, pt(1.5));
    p.rect(
      { x: cx + 1.4, y: y + 1.6, w: 4.4, h: 4.4 },
      { fill: t.art.bg || f.meta.accent, r: 0.8 },
    );
    const ini = {
      ...typeStyle('eyebrow'),
      color: t.art.fg || readableOn(t.art.bg || f.meta.accent),
    };
    p.text(
      ([...t.name][0] ?? '').toUpperCase(),
      cx + 1.4,
      y + 1.6 + (4.4 - p.pen.lineHeight(ini)) / 2,
      ini,
      'center',
      4.4,
    );
    p.text(t.name, cx + 7.2, y + (ch - p.pen.lineHeight(name)) / 2, name, 'left', cw - 8);
  });
  return y + ch - y0;
}

/** The foot: undo icon and the role's line (a drawn ⌘ keycap for the Desk), then the print stamp. */
function foot(
  f: Flow,
  input: PracticeInput,
  role: TrainingRole,
  x: number,
  y: number,
  w: number,
): void {
  const p = f.page;
  const bold = { ...typeStyle('caption', f.meta.size), font: 'semibold' as const };
  const cap = { ...typeStyle('caption', f.meta.size), color: COLORS.muted };
  p.line(x, y, x + w, y, COLORS.ink, pt(1));
  const ty = y + 1.6;
  const lh = p.pen.lineHeight(bold);
  p.icon(
    role === 'manager' ? 'lock' : role === 'kiosk' ? 'clock' : 'undo-2',
    x,
    ty + (lh - 3.4) / 2,
    3.4,
    COLORS.ink,
  );
  const tx = x + 5;
  const [word = '', key = ''] = ROLE_CARD_FOOT.desk.split(' · ');
  if (role === 'desk') {
    p.text(word, tx, ty, bold);
    keycap(p, key, tx + p.pen.measure(word, bold) + 2, ty - 0.6, lh + 1.2);
  } else {
    const n = undoMinutes(input);
    const text =
      role === 'scanner'
        ? n
          ? fillWith(ROLE_CARD_FOOT.scanner, { n })
          : ''
        : ROLE_CARD_FOOT[role];
    if (text) p.text(text, tx, ty, bold, 'left', w - 5);
  }
  p.text(`Printed ${f.meta.printed} · Ed. ${f.meta.edition}`, x, ty + lh + 1.6, cap, 'left', w);
}

function piece(f: Flow, input: PracticeInput, role: TrainingRole, x: number, y: number): void {
  const page = f.page;
  const size = f.meta.size;
  const half = PIECE.w / 2;
  page.rect({ x, y, w: PIECE.w, h: PIECE.h }, { fill: COLORS.white, r: 2 });
  band(f, role, x + 0.4, y + 0.4, half - 0.4, PAD);
  page.rect({ x, y, w: PIECE.w, h: PIECE.h }, { stroke: ruleColor(f.meta), w: pt(1), r: 2 });
  page.line(x + half, y + PAD, x + half, y + PIECE.h - PAD, COLORS.hair, pt(0.5), [1, 1]);
  cropMarks(f, x, y);
  foldTicks(f, x, y);
  const colW = half - PAD * 1.5;
  const lx = x + PAD;
  const rx = x + half + PAD / 2;
  // Left: the four rules, then who to reach.
  const ch = contactsHeight(f);
  const ctop = y + PIECE.h - PAD - ch + 1;
  const rtop = y + BAND_H + 2.4;
  rules(f, input, role, { x: lx, y: rtop, w: colW }, ctop - rtop - 2.5);
  page.line(lx, ctop - 2, lx + colW, ctop - 2, COLORS.hair, pt(0.75));
  contacts(f, input, { x: lx, y: ctop, w: colW });
  // Right: what we accept, the lines that come up, the foot.
  const cap = { ...typeStyle('caption', size), color: COLORS.muted };
  const bold = { ...typeStyle('caption', size), font: 'semibold' as const };
  const eb = { ...typeStyle('eyebrow'), color: COLORS.muted };
  let ry = y + PAD;
  ry += accept(f, input, rx, ry, colW) + 3.4;
  const bottom = y + PIECE.h - PAD - 2 * page.pen.lineHeight(cap) - 3.4;
  page.text(IF_COMES_UP.toUpperCase(), rx, ry, eb);
  ry += page.pen.lineHeight(eb) + 1;
  const tw = colW - 6;
  for (const l of rowsFor(role, input)) {
    if (/\{\w+\}/.test(l.body)) continue;
    const title = lobby(l.title);
    const body = lobby(l.body);
    const bw = tw - page.pen.measure(title, bold) - 1.6;
    const inline = page.pen.wrap(body, bw, cap).length === 1;
    const h = inline
      ? page.pen.lineHeight(bold)
      : page.pen.lineHeight(bold) + page.pen.paraHeight(body, tw, cap);
    if (ry + h + 1.6 > bottom) break;
    page.icon(l.icon, rx, ry + 0.2, 3.4, COLORS.ink);
    page.text(title, rx + 6, ry, bold);
    if (inline) page.text(body, rx + 6 + page.pen.measure(title, bold) + 1.6, ry, cap);
    else page.para(body, rx + 6, ry + page.pen.lineHeight(bold), tw, cap);
    ry += h + 0.8;
    page.line(rx, ry, rx + colW, ry, COLORS.hair, pt(0.5));
    ry += 0.8;
  }
  foot(f, input, role, rx, bottom, colW);
}

/** Your pocket card: one piece per role, two to a page. */
export function pocketPage(f: Flow, input: PracticeInput): void {
  const roles = ROLES.filter((r) => input.door.setup.roles.includes(r));
  const name = KIT_COPY.pocketCard;
  f.start(name);
  const x = f.g.x + (f.g.w - PIECE.w) / 2;
  roles.forEach((role, i) => {
    if (i > 0 && i % 2 === 0) f.start(name);
    const room = contentBottom(f.g) - f.y;
    const gap = Math.min(GAP, Math.max(3, room - 2 * PIECE.h));
    const top = f.y + CROP.off + CROP.len + 2 + (i % 2) * (PIECE.h + gap);
    piece(f, input, role, x, top);
  });
}
