/** Words the shared staff sheet shows on every device that hosts it. */
export const STAFF_SHEET_COPY = {
  pause: 'Pause',
  resume: 'Resume',
} as const;

/** Words of the badge-first staff sheet, shared by every device that hosts it. */
export const BADGE_IN_COPY = {
  tapOrShow: 'BadgeIn',
  orPin: 'Enter PIN',
  thisGuest: 'This guest',
  approve: {
    admit: 'Admit anyway',
    cancel: 'Cancel',
    stale: 'Scan the badge again',
    at: 'at {time}',
    reason: {
      already_done: 'Already checked in',
      still_inside: 'Still inside',
      full: 'Full right now',
      outside_hours: 'Outside hours',
    },
  },
} as const;

/** One line per refusal of a staff act on a customer screen: what happened and what to do. Never a code. */
export const STAFF_ACT_COPY = {
  notAccepted: "This badge can't do that here. Try another badge.",
  again: 'That took too long. Scan your badge again.',
  notAllowed: "This screen can't do that. Use a staff device.",
  wrongPin: 'Wrong PIN. Try again.',
  pinLocked: 'Too many wrong PINs. Try again later or use a staff device.',
  rateLimited: 'Too many tries. Wait a minute and try again.',
  offline: 'No connection. Check the network and try again.',
  failed: 'That did not work. Try again.',
} as const;

/** The server's refusal code, as the line a person reads. */
export function staffActLine(code: string): string {
  switch (code) {
    case 'BADGE_NOT_ACCEPTED':
      return STAFF_ACT_COPY.notAccepted;
    case 'BADGE_CHALLENGE_INVALID':
      return STAFF_ACT_COPY.again;
    case 'SCREEN_ACT_NOT_ALLOWED':
      return STAFF_ACT_COPY.notAllowed;
    case 'PIN_INVALID':
      return STAFF_ACT_COPY.wrongPin;
    case 'PIN_LOCKED':
    case 'KIOSK_PIN_LOCKED':
      return STAFF_ACT_COPY.pinLocked;
    case 'RATE_LIMITED':
      return STAFF_ACT_COPY.rateLimited;
    case 'network':
      return STAFF_ACT_COPY.offline;
    default:
      return STAFF_ACT_COPY.failed;
  }
}
