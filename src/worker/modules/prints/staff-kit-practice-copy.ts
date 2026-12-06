import { SCAN_COPY, SCAN_OCCUPANCY_COPY, SCAN_REASON_COPY } from '../../../shared/copy/scan.ts';
import type { VerdictRef } from '../../../shared/staff-training/rule.ts';

/** Words only the Practice pack prints. Verdict words come from the app's own copy. */
export const PACK_COPY = {
  title: 'Rehearsal Guide',
  testBand: 'Practice · Test only',
  eyebrow: 'Rehearse',
  footer: 'Practice · Test only',
  stays: 'Test only. Stays in the office.',
  contents: 'Contents',
  codesHere: 'Codes on this page only.',
  manager: 'Practice manager: Sam Practice · PIN {pin} · Test only. Real PINs are never printed.',
  scan: 'Scan',
  do: 'Do',
  /** Follows "No entry." where a manager can let some refusals through. */
  managerMay: 'A manager can let some in.',
  see: 'You will see',
  happened: 'What happened',
  keys: 'Keys / touch',
  tap: 'tap',
  trainer: 'Trainer',
  say: 'Say',
  sound: 'Sound',
  type: 'Type {name}',
  seeAbove: 'Code above',
  lostTablet: 'A lost tablet: an admin removes it in the Console.',
  aim: 'Aim at the code.',
  noCode: 'The email has no code.',
  round: 'Practice round · {n}/{m}',
  signOff: 'Mark them in Staff, Trained.',
  nameLine: 'Name',
  askThem: {
    email: 'tap Open your pass.',
    card: 'Scan the code on the card.',
    paper: 'Scan the code on the paper.',
  },
  phoneTime: '5:41',
  askThemLabel: 'Ask them to',
  shownAt: 'Shown at {n}%',
  actualSize: 'Actual size',
  paperAt: '{paper}, shown at {n}%',
  alreadyIn: 'After one form checks in, the others say Already in.',
  forms: 'Forms',
  say_: 'What the scanner will say',
  final: 'Final',
  managerCan: 'A manager can let in',
  red: 'Red: no entry',
  drill: 'Situations drill',
  lobby: 'Opening the Lobby',
  green: 'Green',
  yellow: 'Yellow',
  grey: 'Grey',
  tonight: 'Tonight',
  rule: 'The rule',
  watch: 'Watch it',
  yourCall: 'Your call',
  newTonight: 'New tonight',
  signOffHead: 'Sign-off',
  doorsOpen: 'Doors open',
  managerOnDuty: 'Manager on duty',
  deskIs: 'Desk is',
  watchLine: 'Scan P1 twice, then P2.',
  yourCallNote: 'Ask each. Then give the answer.',
  answer: 'Read the second line. It tells you what to do.',
} as const;

/** The timings of the briefing script (spec section 4.4). */
export const BRIEFING_TIMES = [
  { at: '0:00', key: 'tonight', secs: 30 },
  { at: '0:30', key: 'rule', secs: 60 },
  { at: '1:30', key: 'watch', secs: 60 },
  { at: '2:30', key: 'yourCall', secs: 90 },
  { at: '4:00', key: 'newTonight', secs: 45 },
  { at: '4:45', key: 'signOffHead', secs: 15 },
] as const;

/** Sounds by tone. The app plays them; no shared copy holds them. */
export const SOUND = {
  green: 'High tone',
  yellow: 'Two beeps',
  red: 'Low tone',
  grey: 'No sound',
} as const;

/** Example values for the placeholders in the app's verdict lines. */
const EXAMPLE: Record<string, string> = {
  template: 'a pass',
  event: 'tonight',
  day: 'today',
  date: 'May 1',
  time: '6:00 PM',
  scanner: 'Door 1',
  plan: 'This pass',
  when: '9 AM',
  place: 'Room',
  in: '90',
  capacity: '90',
  ago: '1 min ago',
  done: 'in',
  action: 'Check in',
  flag: 'Check it',
  zone: 'Zone',
  channel: 'Wallet',
  have: '1',
  need: '2',
  used: '3',
  limit: '3',
  wait: '1 min',
  input: 'Settings',
  value: 'new',
  seconds: '10',
  staff: 'a manager',
};

export const fillExample = (s: string, extra: Record<string, string> = {}): string =>
  s.replace(/\{(\w+)\}/g, (_m, k: string) => extra[k] ?? EXAMPLE[k] ?? '');

export type TagWords = {
  head: string;
  sub: string;
  shape: 'circle' | 'triangle' | 'octagon' | 'rounded-square';
};
const SHAPE = {
  green: 'circle',
  yellow: 'triangle',
  red: 'octagon',
  grey: 'rounded-square',
} as const;

/** A verdict's own words: the green word, or the reason's headline and sub. */
export function verdictWords(v: VerdictRef, extra: Record<string, string> = {}): TagWords {
  if (v.tone === 'green')
    return {
      head: SCAN_COPY.verdict[v.word],
      sub: extra.template ?? 'Let them in.',
      shape: 'circle',
    };
  const lines = SCAN_REASON_COPY as Record<string, { headline: string; sub: string }>;
  const occ = SCAN_OCCUPANCY_COPY as Record<string, { headline: string; sub: string }>;
  const line = lines[v.reason as string] ??
    occ[v.reason as string] ?? { headline: v.reason, sub: '' };
  return {
    head: fillExample(line.headline, extra),
    sub: fillExample(line.sub, extra),
    shape: SHAPE[v.tone],
  };
}
