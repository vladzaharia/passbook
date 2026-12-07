import type { PracticeStepId, TrainingModuleId } from '../contracts/scan-practice.ts';
import { type PracticeStepDef, step } from './round-types.ts';
import { APPROVAL_MODE_STEPS, APPROVAL_STEPS, DESK_STEPS, KIOSK_STEPS } from './rounds-b.ts';
import { verdict } from './rule.ts';

const G = { tone: 'green', word: 'checkedIn' } as const;
const STILL_IN = verdict('still_inside');
const DONE_ALREADY = verdict('already_done');

/** The Scanner round: 11 steps, 13 at most with module steps between Your call and Not found. */
export const SCANNER_BASE_BEFORE: readonly PracticeStepDef[] = [
  step('scanner.start', 'guided', 'scan-line', 'camera_live', [], null, ['start_scanning']),
  step('scanner.green', 'guided', 'verdict-in', 'verdict', ['p1'], G),
  step('scanner.yellow', 'guided', 'verdict-decide', 'dismissed', ['p1'], STILL_IN, [
    'scan',
    'done',
  ]),
  step('scanner.undo', 'guided', 'undo-2', 'undone', ['p1'], null, ['undo']),
  step('scanner.red', 'guided', 'verdict-no', 'held_3s', ['p2'], verdict('voided')),
  step('scanner.your_call', 'call', 'verdict-decide', 'choice', ['p3'], verdict('not_yet_valid'), [
    'scan',
    'let_in',
    'done',
  ]),
];

export const SCANNER_BASE_AFTER: readonly PracticeStepDef[] = [
  step(
    'scanner.not_found',
    'guided',
    'search',
    'lookup_closed',
    ['p4'],
    verdict('not_found'),
    ['scan', 'look_up'],
    [
      { action: 'scan', exit: 'verdict' },
      { action: 'look_up', exit: 'lookup_closed' },
    ],
  ),
  step(
    'scanner.wont_scan',
    'guided',
    'scan-tilt',
    'checked_in',
    ['p7'],
    verdict('check_required'),
    ['look_up', 'check_in'],
    [
      { action: 'look_up', exit: 'lookup_closed' },
      { action: 'check_in', exit: 'checked_in' },
    ],
  ),
  step(
    'scanner.manager',
    'guided',
    'shield-user',
    'approved',
    ['p6', 'sam'],
    verdict('needs_approval'),
    ['scan', 'ask_manager', 'manager_pin'],
  ),
  step('scanner.grey', 'read', 'verdict-hold', 'next', [], verdict('network'), ['read']),
  step('scanner.your_turn', 'turn', 'pointer', 'count_or_time', ['p1', 'p2', 'p4']),
];

/** One step per module that has one; modules that only read a card are `read`. */
export const MODULE_STEPS: Partial<Record<TrainingModuleId, PracticeStepDef>> = {
  ins_outs: step(
    'scanner.m_ins_outs',
    'guided',
    'log-out',
    'verdict',
    ['p1'],
    { tone: 'green', word: 'checkedOut' },
    ['direction_out', 'scan'],
  ),
  wrong_door: step(
    'scanner.m_wrong_door',
    'read',
    'signpost',
    'next',
    [],
    verdict('not_accepted'),
    ['read'],
  ),
  groups: step('scanner.m_groups', 'guided', 'group-one-pass', 'checked_in', ['p5'], G, [
    'scan',
    'check_in_more',
  ]),
  screenshots: step('scanner.m_screenshots', 'read', 'screenshot', 'next', [], DONE_ALREADY, [
    'read',
  ]),
  livecode: step(
    'scanner.m_livecode',
    'read',
    'screenshot',
    'next',
    ['lc_verified', 'lc_old', 'lc_static', 'lc_kind'],
    DONE_ALREADY,
    ['read'],
  ),
  printed: step('scanner.m_printed', 'guided', 'card', 'verdict', ['p1'], STILL_IN),
  capacity: step('scanner.m_capacity', 'read', 'full-room', 'next', [], verdict('capacity_full'), [
    'read',
  ]),
  visitors: step(
    'scanner.m_visitors',
    'guided',
    'desk',
    'verdict',
    ['p10'],
    verdict('guest_expired'),
  ),
  tags: step('scanner.m_tags', 'read', 'lost-tag', 'next', [], verdict('tag_lost'), ['read']),
  badges: step(
    'scanner.m_badges',
    'read',
    'id-card-lanyard',
    'next',
    [],
    verdict('level_too_low'),
    ['read'],
  ),
  counter: step('scanner.m_counter', 'read', 'hash', 'next', [], verdict('no_balance'), ['read']),
  pickup: step('scanner.m_pickup', 'read', 'user-round-search', 'next', [], DONE_ALREADY, ['read']),
  marquee: step('scanner.m_marquee', 'read', 'monitor', 'next', [], null, ['read']),
};

export const SCANNER_ROUND_BASE = 11;
export const SCANNER_ROUND_MAX = 13;

/** Module steps that keep their place under the cap, highest priority first; the rest follow the module order, so the first modules in order are dropped last. */
export const STEP_PRIORITY: readonly TrainingModuleId[] = ['livecode'];

/** The steps of one Scanner round: the base, with the module steps of the modules on, in order. Over the cap, the lowest-priority step goes first. */
export function scannerRoundSteps(modulesOn: readonly TrainingModuleId[]): PracticeStepDef[] {
  const base = [...SCANNER_BASE_BEFORE, ...SCANNER_BASE_AFTER];
  const withManager = modulesOn.includes('approval')
    ? base
    : base.filter((s) => s.id !== 'scanner.manager');
  const room = SCANNER_ROUND_MAX - withManager.length;
  const withStep = modulesOn.filter((m) => MODULE_STEPS[m] !== undefined);
  const ranked = [
    ...STEP_PRIORITY.filter((m) => withStep.includes(m)),
    ...withStep.filter((m) => !STEP_PRIORITY.includes(m)),
  ].slice(0, room);
  const extra = withStep
    .filter((m) => ranked.includes(m))
    .map((m) => MODULE_STEPS[m])
    .filter((s): s is PracticeStepDef => s !== undefined);
  const i = SCANNER_BASE_BEFORE.length;
  return [...withManager.slice(0, i), ...extra, ...withManager.slice(i)];
}

export const ROUNDS: Record<'scanner' | 'desk' | 'approval' | 'kiosk', readonly PracticeStepDef[]> =
  {
    scanner: [...SCANNER_BASE_BEFORE, ...SCANNER_BASE_AFTER],
    desk: DESK_STEPS,
    approval: APPROVAL_STEPS,
    kiosk: KIOSK_STEPS,
  };

export const ALL_STEPS: readonly PracticeStepDef[] = [
  ...Object.values(MODULE_STEPS).filter((s): s is PracticeStepDef => s !== undefined),
  ...Object.values(ROUNDS).flat(),
  ...Object.values(APPROVAL_MODE_STEPS),
];

export const STEP_BY_ID = Object.fromEntries(ALL_STEPS.map((s) => [s.id, s])) as Record<
  PracticeStepId,
  PracticeStepDef
>;
