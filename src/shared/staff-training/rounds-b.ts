import { type PracticeStepDef, step } from './round-types.ts';
import { verdict } from './rule.ts';

/** Desk practice: 8 chapters. */
export const DESK_STEPS: readonly PracticeStepDef[] = [
  step(
    'desk.find',
    'guided',
    'search',
    'undone',
    ['drew'],
    { tone: 'green', word: 'checkedIn' },
    ['open_record', 'check_in', 'undo'],
    [
      { action: 'open_record', exit: 'record_open' },
      { action: 'check_in', exit: 'checked_in' },
      { action: 'undo', exit: 'undone' },
    ],
  ),
  step(
    'desk.scan',
    'guided',
    'scan-line',
    'reader_open',
    ['p1'],
    { tone: 'green', word: 'checkedIn' },
    ['scan', 'open_reader'],
    [
      { action: 'scan', exit: 'verdict' },
      { action: 'open_reader', exit: 'reader_open' },
    ],
  ),
  step('desk.problems', 'call', 'siren', 'choice', ['p9', 'p2'], verdict('still_inside'), [
    'scan',
    'let_in',
    'mark_seen',
  ]),
  step(
    'desk.whos_in',
    'guided',
    'activity',
    'marked_out',
    [],
    null,
    ['open_whos_in', 'mark_out'],
    [
      { action: 'open_whos_in', exit: 'panel_open' },
      { action: 'mark_out', exit: 'marked_out' },
    ],
  ),
  step(
    'desk.family',
    'guided',
    'users-round',
    'checked_in',
    ['p5'],
    { tone: 'green', word: 'checkedIn' },
    ['open_record', 'check_in_family'],
  ),
  step('desk.notes', 'guided', 'pointer', 'note_saved', ['drew'], null, ['add_note']),
  step(
    'desk.accepted',
    'guided',
    'wallet-cards',
    'panel_closed',
    [],
    null,
    ['open_accepted', 'show_form', 'close_panel'],
    [
      { action: 'open_accepted', exit: 'panel_open' },
      { action: 'show_form', exit: 'form_shown' },
      { action: 'close_panel', exit: 'panel_closed' },
    ],
  ),
  step('desk.your_turn', 'turn', 'pointer', 'count_or_time', ['p1', 'p2', 'drew']),
];

/** Approval practice: 5 steps, A to E. */
export const APPROVAL_STEPS: readonly PracticeStepDef[] = [
  step('approval.ask', 'guided', 'shield-user', 'checked_in', ['p6'], verdict('needs_approval'), [
    'scan',
    'ask_manager',
  ]),
  step(
    'approval.pin',
    'guided',
    'rectangle-ellipsis',
    'approved',
    ['p6'],
    verdict('needs_approval'),
    ['scan', 'manager_pin'],
  ),
  step(
    'approval.your_call',
    'call',
    'shield-check',
    'decision',
    ['p6'],
    verdict('needs_approval'),
    ['scan', 'manager_pin', 'done'],
  ),
  step('approval.who_decides', 'read', 'shield-user', 'next', [], null, ['read']),
  step('approval.your_turn', 'turn', 'pointer', 'decision', ['p6']),
];

/** One extra approval step per mode: `ROUNDS.approval` keeps the five base steps; `approvalRoundSteps` swaps in the mode's step. */
export const APPROVAL_MODE_STEPS = {
  badge: step(
    'approval.badge',
    'guided',
    'id-card-lanyard',
    'approved',
    ['p6', 'mgr_badge'],
    verdict('needs_approval'),
    ['scan', 'ask_manager'],
  ),
  remote: step(
    'approval.remote',
    'guided',
    'shield-check',
    'approved',
    ['p6'],
    verdict('needs_approval'),
    ['scan', 'ask_manager'],
  ),
} as const;

/** How a manager approves: PIN on the device, a badge at the staff sheet, or from far away. */
export type ApprovalMode = 'pin' | 'badge' | 'remote';

/** The approval round for a mode: the PIN step becomes the mode's step. */
export function approvalRoundSteps(mode: ApprovalMode): readonly PracticeStepDef[] {
  const swap = mode === 'badge' || mode === 'remote' ? APPROVAL_MODE_STEPS[mode] : null;
  if (!swap) return APPROVAL_STEPS;
  return APPROVAL_STEPS.map((s) => (s.id === 'approval.pin' ? swap : s));
}

/** Opening the kiosk: 7 steps. */
export const KIOSK_STEPS: readonly PracticeStepDef[] = [
  step('kiosk.set_out', 'guided', 'kiosk', 'kiosk_online', [], null, ['pair']),
  step('kiosk.guest_view', 'guided', 'user-round-search', 'kiosk_greeted', ['morgan'], null, [
    'find_me',
  ]),
  step('kiosk.refusal', 'guided', 'verdict-no', 'staff_red', ['p2'], verdict('voided')),
  step('kiosk.hours', 'guided', 'clock', 'settings_viewed', [], null, ['open_settings']),
  step(
    'kiosk.help',
    'guided',
    'search',
    'checked_in',
    ['drew'],
    { tone: 'green', word: 'checkedIn' },
    ['look_up', 'check_in'],
  ),
  step('kiosk.close', 'guided', 'pause', 'paused', [], null, ['pause']),
  step('kiosk.recover', 'read', 'cloud-off', 'next', [], null, ['read']),
];
