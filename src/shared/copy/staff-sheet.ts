/** Words the shared staff sheet shows on every device that hosts it. */
export const STAFF_SHEET_COPY = {
  pause: 'Pause',
  resume: 'Resume',
} as const;

/** Words of the badge-first staff sheet, shared by every device that hosts it. */
export const BADGE_IN_COPY = {
  tapOrShow: 'Tap or show your badge',
  orPin: 'or enter your PIN',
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
