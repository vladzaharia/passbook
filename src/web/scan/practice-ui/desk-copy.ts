import type { PracticeStepId } from '../../../shared/contracts/scan-practice.ts';

/** The Desk's words the coach needs that SK1 does not carry. */
export const DESK_COPY = {
  offer: 'Desk practice',
  menu: 'Practice',
  done: 'Done',
  panel: 'Desk practice',
} as const;

/** Each Desk step's instruction icon: the action to take, outline, never a verdict shape. */
export const DESK_ICON: Partial<Record<PracticeStepId, string>> = {
  'desk.find': 'search',
  'desk.scan': 'scan-line',
  'desk.problems': 'siren',
  'desk.whos_in': 'activity',
  'desk.family': 'users-round',
  'desk.notes': 'pointer',
  'desk.accepted': 'wallet-cards',
  'desk.your_turn': 'pointer',
};

/** The Desk has no Accepted passes panel until SK14: chapter 7 is skipped and One more is not offered. */
export const DESK_HAS_ACCEPTED = false;
