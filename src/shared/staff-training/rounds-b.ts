import { type PracticeStepDef, step } from './round-types.ts';

/** Desk practice: 8 chapters. */
export const DESK_STEPS: readonly PracticeStepDef[] = [
  step('desk.find', 'guided', 'search', 'undone', ['drew'], { tone: 'green', word: 'checkedIn' }, [
    'open_record',
    'check_in',
    'undo',
  ]),
  step('desk.scan', 'guided', 'scan-line', 'verdict', ['p1'], { tone: 'green', word: 'checkedIn' }),
  step(
    'desk.problems',
    'call',
    'siren',
    'choice',
    ['p9', 'p2'],
    { tone: 'yellow', reason: 'still_inside' },
    ['scan', 'let_in', 'mark_seen'],
  ),
  step('desk.whos_in', 'guided', 'activity', 'checked_in', [], null, ['open_whos_in', 'mark_out']),
  step(
    'desk.family',
    'guided',
    'users-round',
    'checked_in',
    ['p5'],
    { tone: 'green', word: 'checkedIn' },
    ['open_record', 'check_in_family'],
  ),
  step('desk.notes', 'guided', 'pointer', 'next', ['drew'], null, ['add_note']),
  step('desk.accepted', 'guided', 'wallet-cards', 'next', [], null, ['open_accepted']),
  step('desk.your_turn', 'turn', 'pointer', 'count_or_time', ['p1', 'p2', 'drew']),
];

/** Approval practice: 5 steps, A to E. */
export const APPROVAL_STEPS: readonly PracticeStepDef[] = [
  step(
    'approval.ask',
    'guided',
    'shield-user',
    'checked_in',
    ['p6'],
    { tone: 'yellow', reason: 'needs_approval' },
    ['scan', 'ask_manager'],
  ),
  step(
    'approval.pin',
    'guided',
    'rectangle-ellipsis',
    'approved',
    ['p6'],
    { tone: 'yellow', reason: 'needs_approval' },
    ['scan', 'manager_pin'],
  ),
  step(
    'approval.your_call',
    'call',
    'shield-check',
    'decision',
    ['p6'],
    { tone: 'yellow', reason: 'needs_approval' },
    ['scan', 'manager_pin', 'done'],
  ),
  step('approval.who_decides', 'read', 'shield-user', 'next', [], null, ['read']),
  step('approval.your_turn', 'turn', 'pointer', 'decision', ['p6']),
];

/** Opening the kiosk: 7 steps. */
export const KIOSK_STEPS: readonly PracticeStepDef[] = [
  step('kiosk.set_out', 'guided', 'kiosk', 'kiosk_online', [], null, ['pair']),
  step('kiosk.guest_view', 'guided', 'user-round-search', 'kiosk_greeted', ['morgan'], null, [
    'find_me',
  ]),
  step('kiosk.refusal', 'guided', 'verdict-no', 'staff_red', ['p2'], {
    tone: 'red',
    reason: 'voided',
  }),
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
