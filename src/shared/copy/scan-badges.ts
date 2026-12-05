/** Scanner, admin and portal words for badge sign-in, overrides and levels. */
export const SCAN_BADGE_COPY = {
  useBadge: 'Use badge',
  namePin: 'Name and PIN',
  askManager: 'Ask a manager',
  enterPin: 'Enter your PIN',
  /** One message for not linked, not found, inactive and below level. */
  cantSignIn: "This badge can't sign in here.",
  setBadgePin: 'Set a badge PIN in your account for High.',
  codeExpired: 'Code expired. Refresh the pass.',
  codeExpiredClock: "Check the phone's time.",
  codeUsed: 'This code was just scanned. Use a tag or PIN, or wait for the pass to refresh.',
  approveSummary: 'Approve {summary}?',
  needsLevel: 'Needs {level}. Enter your badge PIN.',
  needsTop: 'Needs Polaris ID.',
  goToDevice: 'Go to device',
  isComing: '{name} is coming',
  needsManagerHere: 'Needs a manager here',
  receipt: 'You approved {summary} on {device} at {time}.',
  notMe: 'Not me',
  pinSet: 'PIN set',
  changePin: 'Change PIN',
  pinWeak: 'Pick a PIN that is not a run or a repeat.',
  badgesOn: 'Staff PIN alone becomes Medium. Actions set to High need a badge and PIN.',
  lowerWarning: 'Low lets a photo of a badge sign in and approve.',
  /** Fill {window} from `rollingWorksUpToS` in `shared/rolling-code.ts`. */
  rollingCadence:
    'Google: every {google}, works up to {window}. Apple: every 30 min, works up to 90 min.',
  linkedNotice: 'Your pass {name} can now sign in to scanning at {org}.',
  stepUp: 'Confirm with Polaris ID',
} as const;

/** Verdict lines for the refused reasons badge sign-in adds; `copy/scan.ts` spreads them. */
export const BADGE_REASON_COPY = {
  code_expired: { headline: 'Code expired', sub: 'Refresh the pass.' },
  code_used: { headline: 'Code used', sub: 'Use a tag or PIN.' },
  level_too_low: { headline: 'Needs more', sub: 'Ask a manager.' },
  rolling_failed: { headline: 'Code not valid', sub: 'Refresh the pass.' },
  rolling_static: { headline: 'Old code', sub: 'Show the live code.' },
} as const;

/** Level names as people read them; `top` is Polaris ID. */
export const ASSURANCE_LEVEL_LABEL = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  top: 'Polaris ID',
} as const;

/** Badge onboarding: wizard, admin dialog, chips and the invite notice. `{host}` is the canonical host. */
export const BADGE_SETUP_COPY = {
  finishSetup: 'Finish badge setup',
  setUpRow: 'Staff badge: Set up',
  setUp: 'Set up',
  steps: ['Badge', 'Code', 'PIN', 'Wallet', 'Scanner app', 'Done'],
  claimPending: 'Claim pending. Check your email.',
  codeTitle: 'Setup code',
  codeHint: 'From your admin or card.',
  codeFooter: 'Type a setup code only at {host}.',
  codeExpired: 'Code expired. Ask an admin for a new one.',
  codeInvalid: 'Code not valid.',
  pinTitle: 'Badge PIN',
  pinAgain: 'Again',
  setPin: 'Set PIN',
  pinLocked: 'Too many tries. Try again at {time}.',
  pinSetDone: 'PIN set',
  testBadge: 'Test badge. PIN not saved.',
  badgeOff: 'Badge off. Ask an admin.',
  walletTitle: 'Add to Wallet',
  inWallet: 'In Wallet',
  openOnPhone: 'Open on your phone',
  linkSpent: 'Ask an admin for a new link.',
  appTitle: 'Scanner app',
  appHint: "Your org's scanners work too.",
  appPairs: 'An admin pairs it.',
  webScanner: 'Web scanner',
  doneReady: 'Badge ready',
  doneAlmost: 'Almost there',
  doneHint: 'On a scanner, tap Use badge.',
  claimed: 'Claimed',
  fix: 'Fix',
  get: 'Get',
  notMeDone: 'We told your admins.',
  linkResultTitle: 'Badge linked',
  copy: 'Copy',
  printCard: 'Print card',
  cardNoShare: 'Do not share',
  newCode: 'New code',
  resendInvite: 'Resend invite',
  dismissReview: 'Dismiss review',
  noHolder: 'This pass has no holder email. Link a pass that has one.',
  holderMismatch: "This pass's holder differs from this person's other badges.",
  pinAlreadySet: 'This person already has a PIN. Reset it first.',
  badgeReady: 'Badge is ready. No invite needed.',
  inviteSubject: 'Set up your staff badge for {org}',
  inviteLine: '{name} can now sign in to scanning at {org}.',
  inviteFooter: 'PassBook never asks for a PIN or code by email.',
  expires: 'Expires',
  firstSignIn: 'First sign-in',
  otherPhone: 'Other phone',
  readySubject: 'Badge ready',
  readyLine:
    '{name} set a badge PIN. Their badge is ready. Check Activity if this was not expected.',
  pinResetLine: 'An admin at {org} reset your badge PIN. Set a new one to sign in at High.',
  notMeBadge: 'Badge: {pass}.',
  notMeSubject: 'Staff badge PIN reported as not theirs at {org}',
  notMeLine: '{name} says the PIN set on their badge was not theirs. Review the badge.',
} as const;

/** Admin staff-list chips, by `badgeState`. `none` shows no chip. */
export const BADGE_STATE_CHIP = {
  none: '',
  invited: 'Invited',
  claimed: 'Claimed',
  pin_set: 'PIN set',
  ready: 'Ready',
  code_expired: 'Code expired',
  review: 'Review',
} as const;

/** Credential chips on a scan result. */
export const CREDENTIAL_CHIP_LABEL = {
  static: 'Static',
  printed: 'Printed',
  rolling: 'Rolling',
  'basic-nfc': 'Basic tag',
  'secure-nfc': 'Secure tag',
  'staff-pin': 'Staff PIN',
  polaris: 'Polaris ID',
  pin: '+ PIN',
} as const;
