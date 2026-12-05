/**
 * Words the coach needs that `shared/copy/scan-practice.ts` (SK1) does not carry yet. Nothing here
 * restates an SK1 string; move these there when SK1 can take them.
 */
export const COACH_MENU_COPY = {
  label: 'Coach menu',
  skip: 'Skip step',
  pause: 'Pause practice',
  end: 'End practice',
} as const;

export const COACH_EXTRA_COPY = {
  coach: 'Practice coach',
  chip: 'Practice',
  showLarge: 'Show large',
  close: 'Close',
  dismiss: 'Dismiss',
  beat: 'Beat {n} of {total}',
  summary: '{n} {unit} · about {m} min',
  resumed: 'Practice resumed',
  paused: 'Practice paused',
  checkIn: 'Check in',
  oneMore: 'One more',
  oneMoreTopic: 'Accepted passes',
  oneMoreTime: '30 s',
  packReady: 'Have the practice pack ready.',
  approvalScenario: 'Casey wants in after the last entry. Tonight: no late entry.',
  /** The one line above the PIN tray or Desk PIN dialog (spec 3.6 B). */
  approvalHeld: 'Read what you approve.',
  approvalCallApproved: 'Approved under your name.',
  approvalCallClosed: 'Not approved. Casey is not let in.',
} as const;

/** First real verdict notes by reason (spec section 3.2): the situation pictogram and one line. Other reasons use the rule of their colour. */
export const REASON_NOTES: Record<string, { icon: string; line: string }> = {
  already_done: { icon: 'verdict-decide', line: 'Already in. Check ID. Done changes nothing.' },
  not_yet_valid: {
    icon: 'calendar-clock',
    line: 'Not open yet. Follow your door rule or ask your manager.',
  },
  outside_hours: { icon: 'calendar-clock', line: 'Outside hours. Ask your manager.' },
  voided: { icon: 'voided', line: 'Voided. No entry, not even a manager.' },
  removed: { icon: 'voided', line: 'Removed. No entry, not even a manager.' },
  expired: { icon: 'voided', line: 'Expired. No entry.' },
  not_found: { icon: 'signpost', line: 'Not a pass here. Use Look up by name.' },
  offline: { icon: 'cloud-off', line: 'Not checked. Hold them and scan again.' },
};
