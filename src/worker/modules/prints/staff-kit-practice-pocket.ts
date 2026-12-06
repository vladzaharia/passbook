import {
  ROLE_CARD_ROW_IDS,
  type TrainingRole,
} from '../../../shared/contracts/scan-practice-ids.ts';
import { KIT_COPY, RULE_COPY } from '../../../shared/copy/scan-practice.ts';
import {
  POCKET_ROW_COPY,
  ROLE_CARD_COPY,
  ROLE_CARD_FOOT,
  ROLE_NAME,
  ROLE_RULE_COPY,
} from '../../../shared/copy/scan-practice-cards.ts';
import { PRESET_BY_ID } from '../../../shared/staff-training/presets.ts';
import { RULE } from '../../../shared/staff-training/rule.ts';
import { POCKET_ROWS, ROLE_CARD_ROW_ICONS } from '../../../shared/staff-training/situations.ts';
import { COLORS } from './pdf-kit.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { ruleColor } from './staff-kit-guide.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { fillWith } from './staff-kit-practice-parts.ts';
import { verdictShape } from './staff-kit-tag.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/** A 6 x 4 in piece, two to a Letter page, with crop marks and a fold tick. */
const PIECE = { w: 152.4, h: 101.6 };
const CROP = { off: 3.175, len: 6.35 };
const ROLES: readonly TrainingRole[] = ['scanner', 'desk', 'manager', 'kiosk'];
const PAD = 5;
const GAP = 12;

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

function piece(f: Flow, input: PracticeInput, role: TrainingRole, x: number, y: number): void {
  const page = f.page;
  const size = f.meta.size;
  const ink = ruleColor(f.meta);
  const body = typeStyle('body', size);
  const cap = typeStyle('caption', size);
  const bold = { ...body, font: 'semibold' as const };
  page.rect({ x, y, w: PIECE.w, h: PIECE.h }, { fill: COLORS.white, stroke: ink, w: pt(1), r: 2 });
  cropMarks(f, x, y);
  foldTicks(f, x, y);
  const colW = (PIECE.w - PAD * 3) / 2;
  const lx = x + PAD;
  const rx = x + PAD * 2 + colW;
  // Left: who, the four rules, who to ask.
  let ly = y + PAD;
  page.text(f.meta.orgName, lx, ly, typeStyle('heading', size), 'left', colW - 22);
  page.rect({ x: lx + colW - 20, y: ly, w: 20, h: 5 }, { fill: ink, r: 2.5 });
  page.text(
    ROLE_NAME[role],
    lx + colW - 20,
    ly + 0.8,
    { ...cap, color: COLORS.white },
    'center',
    20,
  );
  ly += 9;
  for (const r of RULE) {
    verdictShape(page, r.shape, r.tone, lx, ly, 5);
    page.text(RULE_COPY[r.id].heading, lx + 7, ly, bold, 'left', colW - 7);
    const action =
      role === 'scanner'
        ? RULE_COPY[r.id].action
        : fillWith(ROLE_RULE_COPY[role][r.id], { name: 'Sam' });
    ly += page.pen.lineHeight(bold) + 0.3;
    ly += page.para(action, lx + 7, ly, colW - 7, cap, 3) + 2;
  }
  const mgr = input.door.approvers.filter((a) => a.role === 'manager').map((a) => a.name);
  const blank = '________';
  page.text(`${KIT_COPY.managerTonight}: ${mgr[0] ?? blank}`, lx, ly, cap);
  ly += page.pen.lineHeight(cap) + 0.8;
  page.text(`${KIT_COPY.reachBy}: ${input.door.setup.contacts[0] ?? blank}`, lx, ly, cap);
  // Right: what we accept, then the rows.
  let ry = y + PAD;
  page.text(KIT_COPY.weAccept, rx, ry, bold);
  ry += page.pen.lineHeight(bold) + 0.3;
  const names = input.templates.map((t) => t.name).join(' · ');
  ry += page.para(names, rx, ry, colW, cap, 2) + 2;
  const foot = fillWith(ROLE_CARD_FOOT[role], {});
  const bottom = y + PIECE.h - PAD - 2 * page.pen.lineHeight(cap) - 1;
  for (const l of rowsFor(role, input)) {
    if (/\{\w+\}/.test(l.body)) continue;
    const h = 5 + page.pen.wrap(l.body, colW - 8, cap, 4).length * page.pen.lineHeight(cap);
    if (ry + h > bottom) break;
    page.icon(l.icon, rx, ry, 5, ink);
    page.text(l.title, rx + 7, ry, bold, 'left', colW - 7);
    const used = page.para(l.body, rx + 7, ry + page.pen.lineHeight(bold), colW - 7, cap, 4);
    ry += page.pen.lineHeight(bold) + used + 1.5;
  }
  if (!/\{\w+\}/.test(ROLE_CARD_FOOT[role])) {
    page.line(rx, bottom, rx + colW, bottom, ink, pt(0.75));
    page.text(foot, rx, bottom + 1, cap, 'left', colW);
  }
  page.text(
    `Printed ${f.meta.printed} · Ed. ${f.meta.edition}`,
    rx,
    y + PIECE.h - PAD - page.pen.lineHeight(cap),
    cap,
    'left',
    colW,
  );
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
    const gap = Math.min(GAP, Math.max(8, room - 2 * PIECE.h));
    const top = f.y + CROP.off + CROP.len + 2 + (i % 2) * (PIECE.h + gap);
    piece(f, input, role, x, top);
  });
}
