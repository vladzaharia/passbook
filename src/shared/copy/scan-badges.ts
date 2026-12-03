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
  receiptMail:
    'Your badge approved {line} at {org}, asked by {requester}. If this was not you, choose Not me.',
  notMeConfirm: 'Your badge link ends and an admin is told.',
  approvalsEmpty: 'No approvals yet.',
  approvalsTitle: 'Approvals',
  approvalState: { granted: 'Granted', used: 'Used', disowned: 'Not me' },
  approvalMeta: '{requester} on {device}',
  notMeDone: 'Badge link ended.',
  pinSet: 'PIN set',
  changePin: 'Change PIN',
  pinWeak: 'Pick a PIN that is not a run or a repeat.',
  badgesOn: 'Staff PIN alone becomes Medium. Actions set to High need a badge and PIN.',
  lowerWarning: 'Low lets a photo of a badge sign in and approve.',
  rollingCadence: 'Google: every {google}. Apple: every 30 min, works up to 90 min.',
  linkedNotice: 'Your pass {name} can now sign in to scanning at {org}.',
  stepUp: 'Confirm with Polaris ID',
} as const;

/** Verdict lines for the refused reasons badge sign-in adds; `copy/scan.ts` spreads them. */
export const BADGE_REASON_COPY = {
  code_expired: { headline: 'Code expired', sub: 'Refresh the pass.' },
  code_used: { headline: 'Code used', sub: 'Use a tag or PIN.' },
  level_too_low: { headline: 'Needs more', sub: 'Ask a manager.' },
  rolling_failed: { headline: 'Code not valid', sub: 'Refresh the pass.' },
} as const;

/** Level names as people read them; `top` is Polaris ID. */
export const ASSURANCE_LEVEL_LABEL = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  top: 'Polaris ID',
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
