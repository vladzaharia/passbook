import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { PACK_COPY } from './staff-kit-practice-copy.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { pillRow } from './staff-kit-practice-meet-ui.ts';
import { buddyNote, fillWith, heading, type Item, items } from './staff-kit-practice-parts.ts';

const K = KIOSK_COPY;
const NAME = { name: 'Taylor' };
const WORDS = {
  guestsCan: 'Guests can',
  says: 'When the Lobby says, you do',
  nothing: 'Nothing to do.',
  scan: 'Scan their pass on your device. It says why.',
  find: 'Look them up by name.',
  paused: 'Help them, or wait a minute.',
  code: 'Check who they are visiting.',
  go: 'Go. They are waiting.',
  still: 'Nothing. It goes home by itself.',
  back: 'It is paused.',
  offline: 'Check them in on your device.',
  hours: 'Hours, not a fault.',
  guestCodes: 'Guest codes',
  walkIns: 'Walk-ins',
  help: 'Help them read. Never sign for them.',
  groups: 'Groups',
  menu: 'Staff menu',
  hold: 'Hold the top-left corner, over the logo, for 2 seconds.',
  admit: 'the last guest it refused.',
  unpair: 'forgets the Lobby. Pause it to close.',
} as const;

/** Lobby guests: what guests can do, what the Lobby says and what you do. */
export function guestsPage(f: Flow, input: PracticeInput): void {
  const mods = input.door.modules;
  const visitors = mods.includes('visitors');
  f.start(PACK_COPY.lobby);
  heading(f, WORDS.guestsCan);
  pillRow(f, [
    K.home.welcome,
    K.home.findMe,
    ...(visitors ? [K.home.haveCode, K.home.newHere] : []),
    ...(mods.includes('ins_outs') ? [K.home.leaving] : []),
    K.home.help,
    K.home.access,
  ]);
  heading(f, WORDS.says);
  const says: Item[] = [
    { lead: `${fillWith(K.pass.greet, NAME)} · ${K.pass.in}`, text: `${WORDS.nothing}` },
    { lead: CUSTOMER_COPY.refusedLine, text: `${WORDS.scan}` },
    { lead: K.findMe.notFound, text: `${WORDS.find}` },
    { lead: K.findMe.lockedTitle, text: `${WORDS.paused}` },
    ...(visitors ? [{ lead: K.code.bad, text: `${WORDS.code}` }] : []),
    { lead: K.help.title, text: `${WORDS.go}` },
    { lead: K.state.still, text: `${WORDS.still}` },
    { lead: K.state.paused, text: `${WORDS.back}` },
    { lead: CUSTOMER_COPY.reconnecting, text: `${WORDS.offline}` },
    { lead: `${K.state.closed} · ${fillWith(K.state.opens)}`, text: `${WORDS.hours}` },
  ];
  items(f, says, 'dot');
  if (visitors) {
    heading(f, WORDS.guestCodes);
    pillRow(f, [
      K.code.title,
      fillWith(K.code.guestOf, { host: 'a host' }),
      fillWith(K.code.hostTold, { host: 'them' }),
    ]);
    heading(f, WORDS.walkIns);
    items(f, [
      { text: K.walkIn.steps },
      { text: `${K.walkIn.forMinor}. ${WORDS.help}` },
      { text: `${K.handoff.scanToAdd}.` },
    ]);
  }
  if (mods.includes('groups')) {
    heading(f, WORDS.groups);
    pillRow(f, [K.group.whosHere, K.group.howMany, fillWith(K.group.checkInN, { n: '3' })]);
  }
  heading(f, WORDS.menu);
  items(f, [
    { text: WORDS.hold },
    { lead: K.staff.admitAnyway, text: `${WORDS.admit}` },
    { lead: K.staff.unpair, text: WORDS.unpair },
  ]);
  buddyNote(f, 'ready', 'The Lobby is polite. You see why.');
}
