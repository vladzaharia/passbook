import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { SCAN_HANDHELD_COPY } from '../../../shared/copy/scan-handheld.ts';
import { SCAN_HELP_COPY } from '../../../shared/copy/scan-help.ts';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { OPERATOR_COPY } from '../../../shared/copy/scan-operator.ts';
import { PERSONAS } from '../../../shared/staff-training/personas.ts';
import { COLORS } from './pdf-kit.ts';
import { aim, type Box, barNote, button, tablet } from './staff-kit-draw-fb.ts';
import { buddyFit } from './staff-kit-fb-cols.ts';
import { phoneRow, type Screen } from './staff-kit-fb-screens.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { ruleColor } from './staff-kit-guide.ts';
import type { KitPage } from './staff-kit-model.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { fillWith, heading } from './staff-kit-practice-parts.ts';
import { chip, TABLE_COPY } from './staff-kit-practice-table.ts';
import { pt, typeStyle, VERDICT_COLORS, WHITE } from './staff-kit-tokens.ts';

const SHIFT = SCAN_HANDHELD_COPY.shift;
/** Section words for this page; screen words come from the app's copy. */
const CLOSE_COPY = {
  title: 'Close of the shift',
  before: 'Before you go',
  end: 'End shift',
  lobby: 'The Lobby shows',
  thenWord: 'Then',
  menu: 'Menu',
  problems: 'Desk: {tab} is clear',
  problemsBody: 'It reads {empty} Or tell the next person.',
  lobbyPause: 'Lobby: Pause',
  lobbyBody: 'Staff menu. It shows {paused}.',
  plug: 'Plug the device in',
  plugBody: 'Leave it where the next shift finds it.',
  tapEnd: 'Tap End shift.',
  endOr: 'End shift, or Keep scanning.',
  paired: 'Still paired',
  next: 'The next shift starts here.',
  shared: 'Shared device:',
  told: 'Something happened? Tell the manager tonight. Contacts are on the Door guide.',
  buddy: 'Ending a shift never unpairs the device.',
} as const;

interface Check {
  icon: string;
  head: string;
  body: string;
}

function checks(input: PracticeInput): Check[] {
  const roles = input.door.setup.roles;
  const list: Check[] = [
    { icon: 'undo', head: SCAN_HANDHELD_COPY.sheet.recent, body: SCAN_COPY.undo.tooLate },
  ];
  if (roles.includes('desk'))
    list.push({
      icon: 'desk',
      head: CLOSE_COPY.problems.replace('{tab}', OPERATOR_COPY.tabs.problems),
      body: CLOSE_COPY.problemsBody.replace('{empty}', OPERATOR_COPY.problems.empty),
    });
  if (input.lobby)
    list.push({
      icon: 'kiosk',
      head: CLOSE_COPY.lobbyPause,
      body: CLOSE_COPY.lobbyBody.replace('{paused}', KIOSK_COPY.state.paused),
    });
  list.push({ icon: 'smartphone', head: CLOSE_COPY.plug, body: CLOSE_COPY.plugBody });
  if (list.length % 2)
    list.push({
      icon: 'back-online',
      head: fillWith(SCAN_HANDHELD_COPY.queue.waiting, { n: '3' }),
      body: SCAN_HANDHELD_COPY.sheet.notConfirmedNote,
    });
  return list;
}

/** A check card: icon, bold head, its line, and a tick box at the top right. Returns its height. */
function card(
  p: KitPage,
  c: Check,
  b: Omit<Box, 'h'>,
  accent: string,
  size: Flow['meta']['size'],
  h?: number,
): number {
  const hs = typeStyle('action', size);
  const cs = typeStyle('body', size);
  const tw = b.w - 22;
  const inner = p.pen.paraHeight(c.head, tw, hs) + p.pen.paraHeight(c.body, tw, cs);
  const hh = h ?? inner + 7;
  p.rect({ ...b, h: hh }, { fill: WHITE, stroke: COLORS.ink, w: pt(1.25), r: 2 });
  p.icon(c.icon, b.x + 4, b.y + (hh - 7) / 2, 7, accent);
  const y = b.y + (hh - inner) / 2;
  const t = p.para(c.head, b.x + 14, y, tw, hs);
  p.para(c.body, b.x + 14, y + t, tw, cs);
  p.rect({ x: b.x + b.w - 7, y: b.y + 3, w: 3.6, h: 3.6 }, { stroke: accent, w: pt(1.25), r: 0.5 });
  return hh;
}

const capB = { ...typeStyle('caption'), font: 'semibold' as const };
const cap = typeStyle('caption');

const menuScreen =
  (who: string): Screen =>
  (p, s, accent) => {
    p.text(CLOSE_COPY.menu, s.x + 1, s.y + 1, capB);
    p.text(who, s.x + 1, s.y + 1 + p.pen.lineHeight(capB), cap);
    let y = s.y + 3 + 2 * p.pen.lineHeight(capB);
    for (const b of [SCAN_HANDHELD_COPY.sheet.recent, SCAN_HELP_COPY.shift.signOut]) {
      button(p, { x: s.x + 1, y, w: s.w - 2, h: 5.2 }, b, accent);
      y += 6.4;
    }
    button(p, { x: s.x + 1, y: s.y + s.h - 6.6, w: s.w - 2, h: 5.6 }, SHIFT.end, accent, {
      primary: true,
      tap: true,
    });
  };

const shiftScreen: Screen = (p, s, accent) => {
  p.text(SHIFT.title, s.x + 1, s.y + 1, capB);
  p.para(
    SHIFT.you.replace('{in}', '48').replace('{refused}', '2').replace('{undone}', '1'),
    s.x + 1,
    s.y + 2 + p.pen.lineHeight(capB),
    s.w - 2,
    cap,
  );
  button(p, { x: s.x + 1, y: s.y + s.h - 6.4, w: s.w - 2, h: 5.2 }, SHIFT.keep, accent);
  button(p, { x: s.x + 1, y: s.y + s.h - 13, w: s.w - 2, h: 5.6 }, SHIFT.end, accent, {
    primary: true,
    tap: true,
  });
};

const pairedScreen =
  (org: string, door: string): Screen =>
  (p, s, accent) => {
    p.para(org, s.x + 1, s.y + 1, s.w - 2, capB);
    p.text(door, s.x + 1, s.y + 1 + p.pen.paraHeight(org, s.w - 2, capB), cap);
    const top = s.y + 4 + p.pen.paraHeight(org, s.w - 2, capB) + p.pen.lineHeight(cap);
    const side = Math.min(s.w - 6, s.y + s.h - 9 - top);
    aim(p, { x: s.x + (s.w - side) / 2, y: top, w: side, h: side }, accent);
    button(
      p,
      { x: s.x + 1, y: s.y + s.h - 6.4, w: s.w - 2, h: 5.2 },
      SCAN_COPY.actions.startNewShift,
      accent,
    );
  };

/** Close of the shift: a check card grid, the End shift screens, the Lobby's signs, then what follows. */
export function closePage(f: Flow, input: PracticeInput): void {
  f.start(CLOSE_COPY.title, true, MEET_COPY.part.real);
  chip(f, TABLE_COPY.read);
  const size = f.meta.size;
  const acc = ruleColor(f.meta);
  heading(f, CLOSE_COPY.before);
  const list = checks(input);
  const gap = 5;
  const cw = (f.g.w - gap) / 2;
  const scratch = f.blank();
  for (let i = 0; i < list.length; i += 2) {
    const pair = list.slice(i, i + 2);
    const h = Math.max(...pair.map((c) => card(scratch, c, { x: 0, y: 0, w: cw }, acc, size)));
    f.need(h + 3);
    pair.forEach((c, j) => {
      card(f.page, c, { x: f.g.x + j * (cw + gap), y: f.y, w: cw }, acc, size, h);
    });
    f.y += h + 3;
  }
  f.y += 2;
  heading(f, CLOSE_COPY.end);
  const who = PERSONAS.sam?.name ?? '';
  const items = [
    { screen: menuScreen(who), head: CLOSE_COPY.menu, body: CLOSE_COPY.tapEnd },
    { screen: shiftScreen, head: SHIFT.title, body: CLOSE_COPY.endOr },
    {
      screen: pairedScreen(f.meta.orgName, f.meta.sessionName),
      head: CLOSE_COPY.paired,
      body: CLOSE_COPY.next,
    },
  ];
  const rowH = phoneRow(scratch, 0, 0, f.g.w, acc, items, { maxW: 46, h: 62 });
  f.need(rowH);
  f.y += phoneRow(f.page, f.g.x, f.y, f.g.w, acc, items, { maxW: 46, h: 62 });
  const note = fillWith(SHIFT.pending, { n: '3' });
  f.need(14);
  f.y +=
    barNote(f.page, { x: f.g.x, y: f.y, w: f.g.w / 2 }, 'octagon-x', note, '', VERDICT_COLORS.red) +
    4;
  foot(f, input);
  buddyFit(f, 'happy', CLOSE_COPY.buddy);
}

/** The Lobby's two signs beside the last steps. */
function foot(f: Flow, input: PracticeInput): void {
  const size = f.meta.size;
  const st = typeStyle('heading', size);
  const body = typeStyle('body', size);
  const half = (f.g.w - 8) / 2;
  const lobby = input.lobby;
  const tx = lobby ? f.g.x + half + 8 : f.g.x;
  const tw = lobby ? half : f.g.w;
  const thenH = 14 + f.page.pen.paraHeight(CLOSE_COPY.told, tw, body) + 10;
  f.need(Math.max(thenH, lobby ? 42 : 0));
  const y0 = f.y;
  const head = (x: number, w: number, text: string) => {
    f.page.text(text, x, y0, st);
    const ly = y0 + f.page.pen.lineHeight(st) + 0.8;
    f.page.line(x, ly, x + w, ly, ruleColor(f.meta), pt(1.5));
    return ly + 3;
  };
  let lh = 0;
  if (lobby) {
    const y = head(f.g.x, half, CLOSE_COPY.lobby);
    const tw2 = (half - 5) / 2;
    const big = { ...typeStyle('action', size) };
    [KIOSK_COPY.state.paused, KIOSK_COPY.state.closed].forEach((t, i) => {
      const s = tablet(f.page, { x: f.g.x + i * (tw2 + 5), y, w: tw2, h: tw2 * 0.6 });
      f.page.text(t, s.x, s.y + (s.h - f.page.pen.lineHeight(big)) / 2, big, 'center', s.w);
    });
    lh = y - y0 + tw2 * 0.6;
  }
  let y = head(tx, tw, CLOSE_COPY.thenWord);
  const lw = f.page.text(CLOSE_COPY.shared, tx, y + 1, body) + 2;
  const sw = f.page.pen.measure(SCAN_HELP_COPY.shift.signOut, capB) + 5;
  f.page.rect({ x: tx + lw, y, w: sw, h: 6 }, { stroke: COLORS.ink, w: pt(1.25), r: 1.4 });
  f.page.text(
    SCAN_HELP_COPY.shift.signOut,
    tx + lw,
    y + (6 - f.page.pen.lineHeight(capB)) / 2,
    capB,
    'center',
    sw,
  );
  y += 9;
  y += f.page.para(CLOSE_COPY.told, tx, y, tw, body);
  f.y = Math.min(contentBottom(f.g), Math.max(y, y0 + lh) + 4);
}
