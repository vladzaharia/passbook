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
  oneMore: 'One more',
  packReady: 'Have the practice pack ready.',
} as const;
