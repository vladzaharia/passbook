import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { fillWith } from './staff-kit-practice-parts.ts';
import { typeStyle } from './staff-kit-tokens.ts';

export const K = KIOSK_COPY;
/** Words this page adds; everything the Lobby shows comes from its own copy. */
export const GUESTS_COPY = {
  title: 'Lobby guests',
  guestsCan: 'Guests can',
  says: 'When the Lobby says',
  nothing: 'Nothing.',
  scan: 'Scan their pass on your device. It says why.',
  find: 'Look them up by name.',
  paused: 'Help them, or wait a minute.',
  code: 'Check who they are visiting.',
  go: 'Go. They are waiting.',
  still: 'Nothing. It goes home.',
  back: 'It is paused.',
  offline: 'Check them in on your device.',
  hours: 'Hours, not a fault.',
  guestCodes: 'Guest codes',
  walkIns: 'Walk-ins',
  help: 'Help them read. Never sign for them.',
  groups: 'Groups',
  menu: 'Staff menu',
  hold: 'Hold the top-left corner, over the logo, for 2 seconds.',
  secs: '2 s',
  pause: 'Pause',
  admit: 'the last guest it refused. Check why on your device first.',
  unpair: 'forgets the Lobby. Close with Pause instead.',
  host: 'Jess Moreno',
  guest: 'Taylor',
  opens: 'Sat 6:30 PM',
  buddy: 'The Lobby is polite. You see why.',
} as const;

export interface Sign {
  icon: string;
  head: string;
  sub?: string;
  you: string;
}

export function signs(input: PracticeInput): Sign[] {
  const visitors = input.door.modules.includes('visitors');
  const G = GUESTS_COPY;
  return [
    {
      icon: 'circle-check',
      head: fillWith(K.pass.greet, { name: G.guest }),
      sub: K.pass.in,
      you: G.nothing,
    },
    { icon: 'triangle-exclamation-point', head: CUSTOMER_COPY.refusedLine, you: G.scan },
    { icon: 'user-round-x', head: K.findMe.notFound, you: G.find },
    { icon: 'square-pause', head: K.findMe.lockedTitle, you: G.paused },
    ...(visitors ? [{ icon: 'hash', head: K.code.bad, you: G.code }] : []),
    { icon: 'siren', head: K.help.title, you: G.go },
    { icon: 'clock', head: K.state.still, you: G.still },
    { icon: 'pause', head: K.state.paused, you: G.back },
    { icon: 'cloud-off', head: CUSTOMER_COPY.reconnecting, you: G.offline },
    {
      icon: 'calendar-x',
      head: K.state.closed,
      sub: fillWith(K.state.opens, { when: G.opens }),
      you: G.hours,
    },
  ];
}

export const st = (f: Flow) => ({
  body: typeStyle('body', f.meta.size),
  head: typeStyle('action', f.meta.size),
  cap: typeStyle('caption', f.meta.size),
  sub: typeStyle('heading', f.meta.size),
});

/** The Lobby's home buttons this door shows, each with its icon. */
export function homeItems(input: PracticeInput): [string, string][] {
  const mods = input.door.modules;
  const visitors = mods.includes('visitors');
  return [
    ['wallet', K.home.welcome],
    ['search', K.home.findMe],
    ...(visitors
      ? ([
          ['hash', K.home.haveCode],
          ['user-round', K.home.newHere],
        ] as [string, string][])
      : []),
    ...(mods.includes('ins_outs') ? ([['log-out', K.home.leaving]] as [string, string][]) : []),
    ['siren', K.home.help],
    ['pointer', K.home.access],
  ];
}
