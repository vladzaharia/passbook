import type { ScanReason } from '../contracts/scan.ts';

/** Customer screens show no reason, staff, count or other holder. Every verdict line is here. */
export const CUSTOMER_COPY = {
  welcome: 'Hold up your pass',
  welcomeTo: 'Welcome to {name}',
  holdCode: 'Hold your code up to the camera',
  welcomeTap: 'Tap or hold up your pass',
  backSoon: 'Back soon',
  asleep: 'Asleep',
  cueScan: 'Hold your code up',
  cueTap: 'Tap your phone or card',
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
  holdHeadline: 'Already in',
  goodUntil: 'Good until {when}',
  calmDesk: 'One moment please',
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
  acceptedHere: 'Accepted here',
  mediaWallet: 'Phone wallet',
  mediaTag: 'Card or tag',
  mediaPrint: 'Printed pass',
  mediaCode: 'Pass code',
  acceptedMore: '+{n} more',
  howToScan: 'How to scan',
  wayTap: 'Tap your phone or card here',
  wayCamera: 'Hold your code up to the camera',
  wayReader: 'Hold your code under the light',
  wayStaff: 'Show your pass to staff',
  hours: 'Hours',
  openUntil: 'Open until {time}',
  opensAt: 'Opens {time}',
  goodUntilTime: 'Good until {time}',
  doorsAt: 'Doors {time}',
  event: 'Event',
  getPass: 'Scan to get a pass',
  getPassCode: 'QR code to get a pass',
  message: 'Message',
  wifi: 'Wi-Fi',
  wifiPassword: 'Password {password}',
  help: 'Need help? Ask at the desk',
} as const;

/** Verdict style words, per style and slot. `{name}` is a first name, `{side}` left or right. Offline never uses these. */
/** The line above a hold word that is not already "One moment". */
export const CUSTOMER_HOLD_KICKER = 'One moment';

export const CUSTOMER_VERDICT_COPY = {
  v1: { in: 'Checked in', out: 'Checked out', desk: 'Please see the desk', hold: 'Already in' },
  v2: { in: 'Go', out: 'Exit', desk: 'See staff', hold: 'One moment' },
  v3: {
    in: 'Go ahead',
    out: 'Exit',
    desk: 'Desk on your {side}',
    hold: 'One moment',
    left: 'Go left',
    right: 'Go right',
  },
  v5: {
    in: 'Welcome, {name}',
    inAnon: 'Welcome',
    out: 'See you soon',
    desk: 'Please see the desk',
    hold: 'Already in',
  },
  v6: { in: 'Enjoy the show', out: 'Thanks for coming', desk: 'Ask staff', hold: 'One moment' },
  v7: {
    in: 'Come on in',
    out: 'Have a good night',
    desk: 'Please see the desk',
    hold: 'One moment please',
  },
  v8: { in: 'Go', out: 'Exit', desk: 'Staff', hold: 'One moment' },
  v9: { in: 'Enter', out: 'Exit', desk: 'See staff', hold: 'One moment' },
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
  rolling_static: null,
  code_not_accepted: null,
} as const satisfies Record<ScanReason, string | null>;

export const CUSTOMER_REASON_SUB: Record<ScanReason, string | null> = REASON_SUB;

/** The only sub lines a public card may show. */
export type CustomerSub = Exclude<(typeof REASON_SUB)[ScanReason], null>;

/** The Marquee presets by use, as the sheet's gallery names them. */
export const CUSTOMER_PRESET_NAMES = {
  auto: 'Automatic',
  validator: 'Door',
  split: 'Promo',
  greeting: 'Welcome',
  receipt: 'Payments',
  frame: 'Signage',
  line: 'Queue',
  strip: 'Compact',
  desk: 'Staff desk',
} as const;

/** Verdict styles: the ids are the contract's (v4 is retired), the names are the design's (05-verdict-styles §3). */
export const CUSTOMER_VERDICT_STYLE_NAMES = {
  v1: 'Classic',
  v2: 'Transit GO',
  v3: 'Lane arrows',
  v5: 'Welcome',
  v6: 'Showtime',
  v7: 'Calm',
  v8: 'Big icon',
  v9: 'Word only',
} as const;

/** The customer sheet's own words. Ids that read badly as labels have named maps below. */
export const CUSTOMER_SHEET_COPY = {
  button: 'Screen',
  sheetTitle: 'Customer screen',
  preview: 'As guests see it',
  look: 'Look',
  saved: 'Screen settings saved',
  notSaved: 'Screen settings not saved',
  loading: 'Loading screen settings',
  loadFailed: 'Screen settings did not load.',
  looksFailed: 'Looks did not load.',
  compare: 'Compare plans',
  addOn: 'Add-on',
  noLooks: 'No looks yet',
} as const;

export const includedFromLabel = (plan: string) => `Included from ${plan}`;

export const CUSTOMER_LEVEL_NAMES = {
  setup: 'Scanner',
  session: 'Session',
  device: 'Device',
} as const;

export const CUSTOMER_OUTCOME_NAMES = { ok: 'Ready', refused: 'Refused' } as const;

export const CUSTOMER_MODULE_NAMES = {
  accepted: 'Accepted passes',
  howto: 'How to scan',
  hours: 'Hours',
  event: 'Event',
  getPass: 'Get a pass',
  message: 'Message',
  wifi: 'Wi-Fi',
  help: 'Help',
} as const;

export const CUSTOMER_WORD_SLOT_NAMES = {
  in: 'In',
  out: 'Out',
  value: 'Value',
  hold: 'Hold',
  desk: 'Desk',
} as const;

export const CUSTOMER_LAYOUT_NAMES = {
  stack: 'Stack',
  'arrow-hero': 'Arrow hero',
  'arrow-edge': 'Arrow edge',
  inline: 'Inline',
  text: 'Text',
} as const;

export const CUSTOMER_ARROW_NAMES = {
  shaft: 'Shaft',
  chevron: 'Chevron',
  chevrons: 'Chevrons',
  turn: 'Turn',
  circle: 'Circle',
  block: 'Block',
  none: 'None',
} as const;

export const CUSTOMER_ROUTE_NAMES = {
  ahead: 'Ahead',
  left: 'Left',
  right: 'Right',
  'ahead-left': 'Ahead left',
  'ahead-right': 'Ahead right',
  up: 'Up',
  down: 'Down',
  back: 'Back',
} as const;

export const CUSTOMER_GROUP_TITLE_NAMES = {
  modules: 'Modules',
  verdict: 'Verdict',
  words: 'Words',
  routes: 'Routes',
  timing: 'Timing',
  screen: 'Screen',
  sound: 'Sound',
  buddy: 'Buddy',
  scenes: 'Scenes',
  brightness: 'Brightness',
} as const;

/** The Screen group's control names: Sound and Buddy are switches, Scenes a three-way choice. */
export const CUSTOMER_SCREEN_NAMES = {
  sound: 'Sound',
  buddy: 'Buddy',
  scenes: 'Scenes',
  scenesOff: 'Off',
  scenesIdle: 'Idle',
  scenesLively: 'Lively',
} as const;

export const CUSTOMER_PREVIEW_TAB_NAMES = {
  ready: 'Ready',
  in: 'In',
  out: 'Out',
  value: 'Value',
  hold: 'Hold',
  desk: 'Desk',
  review: 'Review',
} as const;

export const CUSTOMER_FIELD_NAMES = {
  welcome: 'Welcome',
  refused: 'Refused',
  none: 'None',
  screen: 'Screen',
  lane: 'Lane',
  desk: 'Desk',
  hold: 'Hold',
  accepted: 'Accepted',
  pageRules: '{n} page rules',
} as const;

export const CUSTOMER_SUMMARY_COPY = {
  none: 'None',
  modulesOn: '{n} on',
  defaultWords: 'Default words',
  defaultTiming: 'Default timing',
  accepted: '{n} s accepted',
  on: 'On',
  off: 'Off',
} as const;

export const CUSTOMER_AUTO_READOUT = {
  landscape: 'Landscape',
  portrait: 'Portrait',
  line: 'Auto · now {orientation} {width}×{height}',
} as const;
