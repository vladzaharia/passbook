import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { SCAN_HELP_COPY } from '../../../shared/copy/scan-help.ts';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { GUEST_SENTENCES, RULE_COPY } from '../../../shared/copy/scan-practice.ts';
import { SCAN_TRAY_COPY } from '../../../shared/copy/scan-tray.ts';
import { PERSONAS } from '../../../shared/staff-training/personas.ts';
import { verdict } from '../../../shared/staff-training/rule.ts';
import { arrow, barNote, tablet } from './staff-kit-draw-fb.ts';
import { buddyFit } from './staff-kit-fb-cols.ts';
import { GREENLIGHT, greenlit } from './staff-kit-fb-greenlight.ts';
import {
  listScreen,
  phoneRow,
  pinScreen,
  scanScreen,
  wordsScreen,
} from './staff-kit-fb-screens.ts';
import { ruleColor } from './staff-kit-guide.ts';
import { verdictWords } from './staff-kit-practice-copy.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { fillWith, heading } from './staff-kit-practice-parts.ts';
import { chip, TABLE_COPY } from './staff-kit-practice-table.ts';
import { pt, typeStyle, VERDICT_COLORS } from './staff-kit-tokens.ts';

/** Words this page prints beside the app's own screen copy. */
export const ASK_COPY = {
  inPerson: 'In person',
  you: 'You',
  youLine: 'Tap {pin}. Keep the guest with you.',
  manager: 'Manager',
  comes: 'Comes to the device. Taps {choose}.',
  types: 'Types their own PIN.',
  notApproved: 'Not approved? The scan stays as it was.',
  wait: 'The guest waits',
  keep: 'After {ask}, the tag reads {waiting}. Keep scanning the line.',
  lobby: 'The Lobby asks',
  goLobby: 'Go to the Lobby.',
  never: 'Never say or type a PIN on someone’s phone.',
  phone: 'Asked by phone or text? Never. Come to the device.',
  buddy: 'Ask, then keep scanning.',
} as const;

/** Whether the door can ask for a manager: the approval module. */
export const asksForHelp = (input: PracticeInput): boolean =>
  input.door.modules.includes('approval');

/** Get a Greenlight: Enter PIN in four drawn screens, the guest's wait, the Lobby's ask and the one rule. */
export function askPage(f: Flow, input: PracticeInput): void {
  f.start(SCAN_HELP_COPY.requester.ask, true, MEET_COPY.part.real);
  chip(f, TABLE_COPY.read);
  const acc = ruleColor(f.meta);
  const pin = SCAN_TRAY_COPY.pin;
  const template = input.templates[0]?.name ?? 'Pass';
  const raw = verdictWords(verdict('needs_approval'), { template });
  const needs = { ...raw, head: greenlit(raw.head), sub: greenlit(raw.sub) };
  const inWords = verdictWords({ tone: 'green', word: 'checkedIn' }, { template });
  const approves = fillWith(pin.approves, { action: KIOSK_COPY.code.checkIn });
  const inHead = RULE_COPY.in.heading.split(' · ')[1] ?? inWords.head;
  heading(f, GREENLIGHT.get, ASK_COPY.inPerson);
  f.y += 1;
  const items = [
    {
      screen: scanScreen({ words: needs, tone: 'yellow' }, GREENLIGHT.pin),
      head: ASK_COPY.you,
      body: fillWith(ASK_COPY.youLine, { pin: GREENLIGHT.pin }),
    },
    {
      screen: listScreen(
        GREENLIGHT.pinTitle,
        approves,
        [PERSONAS.sam.name ?? '', PERSONAS.morgan.name ?? ''],
        pin.choose,
      ),
      head: ASK_COPY.manager,
      body: fillWith(ASK_COPY.comes, { choose: pin.choose }),
    },
    {
      screen: pinScreen(GREENLIGHT.pinTitle, PERSONAS.sam.name ?? '', 4),
      head: ASK_COPY.manager,
      body: ASK_COPY.types,
    },
    {
      screen: scanScreen(
        { words: inWords, tone: 'green' },
        undefined,
        false,
        greenlit(fillWith(pin.approvedBy, { staff: PERSONAS.sam.name ?? '' })),
      ),
      head: inHead,
      body: ASK_COPY.notApproved,
    },
  ];
  const scratch = f.blank();
  const rowH = phoneRow(scratch, 0, 0, f.g.w, acc, items, { h: 70 });
  f.need(rowH);
  f.y += phoneRow(f.page, f.g.x, f.y, f.g.w, acc, items, { h: 70 }) + 3;
  waitAndLobby(f, input);
  f.need(20);
  f.y +=
    barNote(
      f.page,
      { x: f.g.x, y: f.y, w: f.g.w },
      'octagon-x',
      ASK_COPY.never,
      ASK_COPY.phone,
      VERDICT_COLORS.red,
    ) + 4;
  buddyFit(f, 'wave', ASK_COPY.buddy);
}

/** Two columns: what to say while the guest waits, and the Lobby's Get help on its tablet. */
function waitAndLobby(f: Flow, input: PracticeInput): void {
  const gap = 8;
  const lobby = Boolean(input.lobby);
  const w = lobby ? (f.g.w - gap) / 2 : f.g.w;
  const hs = typeStyle('heading', f.meta.size);
  const quote = typeStyle('action', f.meta.size);
  const body = typeStyle('body', f.meta.size);
  const tw = (w - 10) / 2;
  const th = tw * 0.72;
  const need = pt(40) + (lobby ? th + 12 : 24);
  f.need(need);
  const col = (x: number, text: string) => {
    f.page.text(text, x, f.y, hs);
    const ly = f.y + f.page.pen.lineHeight(hs) + 0.8;
    f.page.line(x, ly, x + w, ly, ruleColor(f.meta), pt(1.5));
    return ly + 3;
  };
  let y = col(f.g.x, ASK_COPY.wait);
  y += f.page.para(`“${GUEST_SENTENCES.waiting}”`, f.g.x, y, w, quote) + 1;
  const keep = fillWith(ASK_COPY.keep, { ask: GREENLIGHT.ask, waiting: GREENLIGHT.waiting });
  y += f.page.para(keep, f.g.x, y, w, body);
  let bottom = y;
  if (lobby) {
    const x = f.g.x + w + gap;
    const ty = col(x, ASK_COPY.lobby);
    const acc = ruleColor(f.meta);
    wordsScreen([CUSTOMER_COPY.welcome])(f.page, tablet(f.page, { x, y: ty, w: tw, h: th }), acc);
    const s1 = { x: x + 3, y: ty + 3, w: tw - 6, h: th - 6 };
    const bw = Math.min(24, s1.w - 6);
    lobbyButton(f, s1.x + (s1.w - bw) / 2, s1.y + s1.h * 0.62, bw, KIOSK_COPY.home.help);
    arrow(f.page, x + tw + 2, x + tw + 8, ty + th / 2);
    wordsScreen([KIOSK_COPY.help.title])(
      f.page,
      tablet(f.page, { x: x + tw + 10, y: ty, w: tw, h: th }),
      acc,
    );
    const capB = { ...typeStyle('caption', f.meta.size), font: 'semibold' as const };
    f.page.text(ASK_COPY.goLobby, x, ty + th + 2, capB);
    bottom = Math.max(bottom, ty + th + 2 + f.page.pen.lineHeight(capB));
  }
  f.y = bottom + 5;
}

function lobbyButton(f: Flow, x: number, y: number, w: number, text: string): void {
  const acc = ruleColor(f.meta);
  f.page.rect({ x, y, w, h: 5.6 }, { stroke: acc, w: pt(2.5), r: 1.4 });
  f.page.text(
    text,
    x,
    y + (5.6 - f.page.pen.lineHeight(typeStyle('caption'))) / 2,
    { ...typeStyle('caption'), font: 'semibold' },
    'center',
    w,
  );
  f.page.icon('pointer', x + w - 2.5, y + 3.1, 5, '#000');
}
