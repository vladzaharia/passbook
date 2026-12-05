import { formatDateTimeIn, formatZoneAbbr } from '@/web/lib/format.ts';

/** Console-only words for badge onboarding; shared words live in `BADGE_SETUP_COPY`. */
export const BADGE_ADMIN_COPY = {
  column: 'Badge',
  noBadge: 'No badge',
  linkBadge: 'Link badge',
  link: 'Link',
  pass: 'Pass',
  holder: 'Holder',
  shownOnce: 'Shown once',
  noCodeNeeded: 'PIN already set. No code needed.',
  resetNoCode: 'PIN reset. Use New code.',
  codeFailed: 'Could not make a code',
  inviteFailed: 'Could not send the invite',
  personMissing: 'This staff member is not in this organization.',
  person: 'staff member',
  badge: 'badge',
  close: 'Close',
  cardTest: 'Test badge',
  notMe: 'Not me',
  inviteSent: 'Invite sent',
  inviteTest: 'Invite sent to the test inbox',
  inviteLimit: 'Invite limit reached. Try again tomorrow.',
  reviewDismissed: 'Review dismissed',
  unlink: 'Unlink',
  unlinked: 'Badge unlinked',
  badgeTitle: 'Staff badge',
  invited: 'Invited',
  pinSet: 'PIN set',
  inWallet: 'In Wallet',
  devices: (n: number) => (n === 1 ? '1 device' : `${n} devices`),
  takeovers: (n: number) => (n === 1 ? '1 takeover' : `${n} takeovers`),
  invites: (n: number) => (n === 1 ? '1 invite' : `${n} invites`),
  notYet: 'Not yet',
  cardSteps: ['Scan the code.', 'Sign in with your email.', 'Choose a PIN.'],
  cardTitle: 'Staff badge',
  done: 'Done',
  resetPin: 'Reset badge PIN',
  badgePin: 'Badge PIN',
  noPin: 'No PIN',
  level: 'Level',
  thisHour: 'This hour',
} as const;

/** A badge time in the org zone, with the zone named: "Dec 9, 5:00 PM PST". */
export const orgTime = (ms: number, timeZone: string): string =>
  `${formatDateTimeIn(ms, timeZone)} ${formatZoneAbbr(ms, timeZone)}`;
