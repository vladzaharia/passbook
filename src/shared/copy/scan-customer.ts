import type { ScanReason } from '../contracts/scan.ts';

/** Customer screens show no reason, staff, count or other holder. Every verdict line is here. */
export const CUSTOMER_COPY = {
  welcome: 'Hold up your pass',
  eyebrowWelcome: 'Welcome',
  eyebrowChecking: 'One moment',
  eyebrowCheckedOut: 'See you soon',
  eyebrowUndone: 'Updated',
  checkingPass: 'Checking pass',
  entryUndone: 'Entry undone',
  refusedLine: 'Please see the desk',
  reading: 'Checking…',
  notSetUp: 'Not set up',
  reconnecting: 'Waiting for connection',
  hello: 'Hello',
  greet: 'Hi, {name}',
  bye: 'Bye, {name}',
  checkedIn: 'Checked in',
  checkedOut: 'Checked out',
  stayed: 'Stayed {stay}',
  added: 'Added {amount}',
  paid: 'Paid {amount}',
  reward: 'Enjoy your reward',
  redeemed: 'Redeemed',
  updated: 'Updated',
  rewardReady: 'Reward ready',
  toPay: 'To pay',
  balanceAfter: 'Balance after: {balance}',
  adding: 'Adding',
  balance: 'Balance {balance}',
  plus: '{label} +{n}',
  plusStamps: { one: '+{n} stamp', other: '+{n} stamps' },
  ofGoal: '{n} of {goal}',
} as const;

/**
 * The sub under the refusal line, per wire reason. `null`: the line stands alone.
 * Never the zone, the plan's other hours or a suspension.
 */
const REASON_SUB = {
  not_found: null,
  code_replaced: null,
  channel_off: null,
  print_replaced: null,
  print_voided: null,
  ambiguous: null,
  test_pass: null,
  live_pass: null,
  not_accepted: null,
  wrong_event: null,
  removed: null,
  voided: null,
  expired: null,
  no_balance: null,
  card_full: null,
  managed_elsewhere: null,
  limit_reached: null,
  zone_not_included: null,
  outside_hours: 'Your plan opens {when}.',
  guest_expired: 'Your guest pass has ended.',
  guest_visits_used: 'Your guest pass has ended.',
  suspended: null,
  tag_lost: null,
  tag_not_allowed: null,
  tag_invalid: null,
  tag_expired: null,
  already_done: null,
  cooldown: null,
  not_yet_valid: null,
  ended: null,
  capacity_full: "We're full right now.",
  check_required: null,
  needs_approval: null,
  stale: null,
  in_progress: null,
  still_inside: "Your last exit wasn't recorded.",
  not_inside: null,
  choose: null,
  code_expired: null,
  code_used: null,
  level_too_low: null,
  rolling_failed: null,
} as const satisfies Record<ScanReason, string | null>;

export const CUSTOMER_REASON_SUB: Record<ScanReason, string | null> = REASON_SUB;

/** The only sub lines a public card may show. */
export type CustomerSub = Exclude<(typeof REASON_SUB)[ScanReason], null>;
