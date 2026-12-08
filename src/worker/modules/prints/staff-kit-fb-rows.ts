import { ROUND_COPY, SIGN_OFF_COPY } from '../../../shared/copy/scan-practice.ts';
import { ROLE_NAME } from '../../../shared/copy/scan-practice-cards.ts';
import { PRESET_COPY } from '../../../shared/copy/scan-practice-presets.ts';
import { BUDDY_MM, BUDDY_RATIO, type BuddyPose } from '../../../shared/paper-buddy.ts';
import {
  type PersonaId,
  PRACTICE_GUEST_EMAIL,
  PRACTICE_MANAGER_PIN,
} from '../../../shared/staff-training/personas.ts';
import { COLORS } from './pdf-kit.ts';
import { fillLine } from './staff-kit-draw-fb.ts';
import { approvalStep } from './staff-kit-fb-approval.ts';
import { DESK_INPUTS, deskInputs } from './staff-kit-fb-desk-inputs.ts';
import { greenlit } from './staff-kit-fb-greenlight.ts';
import { DESK_KEYS } from './staff-kit-fb-happened.ts';
import { lobbyScreen } from './staff-kit-fb-lobby.ts';
import { type KeyCode, type SRow, stepPages } from './staff-kit-fb-steps.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { ruleColor } from './staff-kit-guide.ts';
import { fillExample, PACK_COPY, SOUND } from './staff-kit-practice-copy.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import {
  approvalModeOf,
  happenedOf,
  personaCode,
  personaKey,
  personaName,
  type RoundId,
  roundName,
  stepsOf,
  stepWords,
  TEXT,
} from './staff-kit-practice-rounds.ts';
import { chip, coach, footBoxes, noteBox, TABLE_COPY } from './staff-kit-practice-table.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/** Steps from this index on are read, not rehearsed: they need no practice code. */
const READ_FROM: Partial<Record<RoundId, number>> = { desk: 4, kiosk: 5 };

/** The Lobby is the guest-facing check-in screen; the shared step copy still says kiosk. */
const LOBBY = 'Lobby';
const lobbyWords = (t: string): string =>
  t.replace(/\bkiosk\b/g, LOBBY).replace(/\bKiosk\b/g, LOBBY);

export const COACH: Record<RoundId, string> = {
  scanner: 'Wrong button? Good. Now you know it.',
  desk: 'Problems empty means you are done.',
  approval: 'Read what you approve. It is your name.',
  kiosk: 'Pause at close. Never Unpair.',
};

const ROLE_BY_ROUND = {
  scanner: 'scanner',
  desk: 'desk',
  approval: 'manager',
  kiosk: 'kiosk',
} as const;

/** Personas with no code of their own that a step has the staffer type: Drew by name, Morgan by email. Sam is the manager and is never typed. */
const TYPED: Partial<Record<PersonaId, string>> = {
  drew: personaName('drew').toLowerCase(),
  morgan: PRACTICE_GUEST_EMAIL,
};

/** Rounds whose table has its own What happened column. */
const HAPPENED_COLUMN: ReadonlySet<RoundId> = new Set(['scanner', 'desk']);

/** "family · 4." never leaves the number alone on a line: the spaces around a dot before a count do not break. */
const keepCount = (t: string): string => t.replace(/ · (\d)/g, '\u00A0·\u00A0$1');

/** The compact rows of one round: keys name the codes, the strip on top carries them. */
export function roundRows(input: PracticeInput, id: RoundId): SRow[] {
  const preset = PRESET_COPY[input.preset];
  const scenario = id === 'scanner' ? preset.scanner : preset.desk;
  const template = input.templates[0]?.name ?? 'Pass';
  const readFrom = READ_FROM[id] ?? Number.POSITIVE_INFINITY;
  const words = (t: string) => greenlit(id === 'kiosk' ? lobbyWords(t) : t);
  const shown = new Map<PersonaId, number>();
  const rows: SRow[] = [];
  stepsOf(id, input).forEach((s, i) => {
    const copy = TEXT[s.id];
    if (!copy) return;
    const n = i + 1;
    const rehearse = i < readFrom;
    const keys: { key: string; name: string }[] = [];
    const codes: KeyCode[] = [];
    const notes: string[] = [];
    const same: string[] = [];
    for (const p of s.passes) {
      const seen = shown.get(p);
      if (seen !== undefined) {
        const key = { key: personaKey(p), name: personaName(p) };
        keys.push(key);
        same.push(`${key.key}, ${TABLE_COPY.step} ${seen}`);
        continue;
      }
      const c = rehearse ? personaCode(input, p) : null;
      const typed = TYPED[p];
      if (c) {
        const key = { key: personaKey(p), name: personaName(p) };
        keys.push(key);
        codes.push({ drawing: c.drawing, ...key, ...(c.caption ? { caption: c.caption } : {}) });
        shown.set(p, n);
      } else if (rehearse && typed) notes.push(PACK_COPY.type.replace('{name}', typed));
    }
    if (same.length) notes.unshift(`${TABLE_COPY.sameCode}: ${same.join(' · ')}`);
    if (s.id === 'desk.scan') notes.push(DESK_INPUTS.scanNote);
    const w = s.verdict ? stepWords(s.id, s.verdict, template, preset.opens) : null;
    const v = w ? { ...w, head: greenlit(w.head), sub: greenlit(w.sub) } : null;
    const screen = id === 'kiosk' ? lobbyScreen(s.id) : undefined;
    const happened = words(happenedOf(s.id, fillExample(copy.happened, { scenario, n: '3' })));
    const own = HAPPENED_COLUMN.has(id);
    const stepKeys = id === 'desk' ? DESK_KEYS[s.id] : undefined;
    rows.push({
      disc: id === 'approval' ? String.fromCharCode(64 + n) : String(n),
      title: words(copy.title),
      icon: s.icon,
      keys,
      doText: keepCount(
        words(fillExample(copy.instruction, { scenario, n: '3', action: 'Check in' })),
      ),
      notes,
      ...(v && s.verdict
        ? { tag: v, tone: s.verdict.tone, sound: SOUND[s.verdict.tone] }
        : own
          ? {}
          : { seeText: happened }),
      ...(own ? { happened } : {}),
      ...(stepKeys ? { stepKeys } : {}),
      ...(screen ? { screen } : {}),
      tick: rehearse,
      codes,
    });
  });
  return rows;
}

const PIN_H = 11;

/** The practice manager in a solid box: who, the PIN in a mono chip, and the test-only line. */
export function pinBox(f: Flow): void {
  const [who = '', pin = '', note = ''] = PACK_COPY.manager
    .replace('{pin}', PRACTICE_MANAGER_PIN)
    .split(' · ');
  const body = typeStyle('body', f.meta.size);
  const act = typeStyle('action', f.meta.size);
  const cap = typeStyle('caption', f.meta.size);
  const h = PIN_H;
  f.page.rect(
    { x: f.g.x, y: f.y, w: f.g.w, h },
    { fill: COLORS.wash, stroke: ruleColor(f.meta), w: pt(1), r: pt(5) },
  );
  const mid = f.y + h / 2;
  f.page.icon('shield-check', f.g.x + 3, mid - 2.5, 5, COLORS.ink);
  let x = f.g.x + 10;
  f.page.text(who, x, mid - f.page.pen.lineHeight(act) / 2, act);
  x += f.page.pen.measure(who, act) + 5;
  const ps = { ...typeStyle('code', f.meta.size), color: COLORS.ink };
  const pw = f.page.pen.measure(pin, ps) + 5;
  f.page.rect(
    { x, y: mid - 3.2, w: pw, h: 6.4 },
    { fill: COLORS.white, stroke: COLORS.ink, w: pt(1), r: 1 },
  );
  f.page.text(pin, x, mid - f.page.pen.lineHeight(ps) / 2, ps, 'center', pw);
  x += pw + 5;
  f.page.para(
    note,
    x,
    mid - f.page.pen.lineHeight(cap) / 2,
    f.g.x + f.g.w - x - 3,
    { ...body, ...cap },
    2,
  );
  f.y += h + 3;
}

/** Name and Signed off lines across `w` (the full width by default): the trainer signs the round off. */
export function signOffBox(f: Flow, w = f.g.w): void {
  const cap = typeStyle('caption', f.meta.size);
  const lh = f.page.pen.lineHeight(cap);
  f.need(lh + 10);
  const y = f.y + 7;
  const half = (w - 8) / 2;
  for (const [i, label] of [PACK_COPY.nameLine, SIGN_OFF_COPY.signedOff].entries()) {
    const x = f.g.x + i * (half + 8);
    f.page.line(x, y, x + half, y, COLORS.ink, pt(0.75));
    f.page.text(label, x, y + 1, cap);
  }
  f.y = y + lh + 4;
}

/** One practice round: chip, codes note, then pages of code strip and compact steps. */
export function roundPage(f: Flow, input: PracticeInput, id: RoundId): void {
  f.start(roundName(id));
  chip(f, `${PACK_COPY.eyebrow} · ${ROUND_COPY[id].minutes} ${TABLE_COPY.minutes}`);
  if (id !== 'approval')
    noteBox(f, `${PACK_COPY.codesHere} ${id === 'kiosk' ? LOBBY : ROLE_NAME[ROLE_BY_ROUND[id]]}.`);
  if (id === 'desk') deskInputs(f);
  let rows = roundRows(input, id);
  const [first] = rows;
  if (id === 'approval' && first) {
    if (approvalModeOf(input.door.greenlight) === 'pin') pinBox(f);
    approvalStep(f, first);
    rows = rows.slice(1);
  }
  const pinAt = stepsOf(id, input).findIndex((s) => s.actions.includes('manager_pin'));
  const pinRow = id !== 'approval' && pinAt >= 0 ? rows[pinAt] : undefined;
  let pinDone = false;
  const ends = () => {
    if (id === 'scanner')
      footBoxes(f, [{ text: PACK_COPY.aim }, { text: PACK_COPY.noCode, dash: true }]);
    if (id === 'desk') {
      f.need(8);
      f.page.text(TABLE_COPY.finish, f.g.x, f.y, typeStyle('body', f.meta.size));
      f.y += 7;
    }
  };
  const pose: BuddyPose = id === 'scanner' ? 'happy' : id === 'kiosk' ? 'wave' : 'ready';
  // A round that runs over has its coach at the foot of its first page, as in the mockup.
  let coached = false;
  const close = () => (coached ? signOffBox(f) : footer(f, COACH[id], pose));
  const closeH = f.measure(close);
  const bh = BUDDY_MM.default * BUDDY_RATIO;
  stepPages(f, rows, {
    extra: (page) => (pinRow && !pinDone && page.includes(pinRow) ? PIN_H + 3 : 0),
    before: (page) => {
      if (pinRow && !pinDone && page.includes(pinRow)) {
        pinBox(f);
        pinDone = true;
      }
    },
    tail: f.measure(ends) + closeH,
    turn: {
      h: bh + 5,
      draw: () => {
        if (f.y + bh + 3 > contentBottom(f.g)) return;
        f.y = contentBottom(f.g) - bh - 3;
        coach(f, COACH[id], pose);
        coached = true;
      },
    },
  });
  ends();
  notesLines(f, closeH + 2);
  f.filler(close);
}

/** Ruled trainer notes in the room left above a `keep` mm footer, when a page would end part empty. */
export function notesLines(f: Flow, keep: number): void {
  const free = contentBottom(f.g) - f.y - keep;
  if (free < 30) return;
  f.filler(() => ruled(f, free));
}

/** More ruled lines than this read as a blank page, not room for notes. */
const NOTE_LINES = 6;

function ruled(f: Flow, free: number): void {
  const n = Math.min(NOTE_LINES, Math.floor((free - 8) / 9));
  fillLine(f.page, f.g.x, f.y + 2, f.g.w, TABLE_COPY.notes);
  for (let i = 1; i <= n; i++) {
    const y = f.y + 6 + i * 9;
    f.page.line(f.g.x, y, f.g.x + f.g.w, y, COLORS.hair, pt(0.75));
  }
  f.y += 8 + n * 9;
}

/** Sign-off lines on the left and the coach on the right of one band, stacked when the band is too narrow. */
function footer(f: Flow, text: string, pose: BuddyPose): void {
  const bw = BUDDY_MM.default;
  const bh = bw * BUDDY_RATIO;
  const left =
    f.g.w - (f.page.pen.measure(text, typeStyle('action', f.meta.size)) + 8 + 3 + bw) - 8;
  if (left < 56) {
    signOffBox(f);
    coach(f, text, pose);
    return;
  }
  f.need(bh + 3);
  const y = f.y;
  f.y += (bh - 10) / 2 - 3;
  signOffBox(f, left);
  f.y = y;
  coach(f, text, pose);
}
