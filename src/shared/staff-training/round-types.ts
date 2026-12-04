import type { PracticeRound, PracticeStepId } from '../contracts/scan-practice.ts';
import type { PersonaId } from './personas.ts';
import type { VerdictRef } from './rule.ts';

/** What the trainee does; the label is the app's own button word where there is one. */
export const STEP_ACTIONS = [
  'start_scanning',
  'scan',
  'done',
  'undo',
  'look_up',
  'let_in',
  'ask_manager',
  'manager_pin',
  'check_in',
  'direction_out',
  'check_in_more',
  'check_in_family',
  'open_record',
  'open_whos_in',
  'mark_out',
  'add_note',
  'open_accepted',
  'mark_seen',
  'pair',
  'find_me',
  'open_settings',
  'pause',
  'read',
  'open_reader',
  'show_form',
  'close_panel',
] as const;
export type StepAction = (typeof STEP_ACTIONS)[number];

/** How a step ends. `next` is a read step the trainee moves past. */
export const STEP_EXITS = [
  'camera_live',
  'verdict',
  'dismissed',
  'undone',
  'held_3s',
  'choice',
  'lookup_closed',
  'checked_in',
  'approved',
  'next',
  'count_or_time',
  'decision',
  'kiosk_online',
  'kiosk_greeted',
  'staff_red',
  'settings_viewed',
  'paused',
  'record_open',
  'reader_open',
  'panel_open',
  'form_shown',
  'panel_closed',
  'marked_out',
  'note_saved',
] as const;
export type StepExit = (typeof STEP_EXITS)[number];

/** One checked beat of a step: the action the trainee does and the real check that ticks it. */
export interface StepBeat {
  action: StepAction;
  exit: StepExit;
}

export interface PracticeStepDef {
  id: PracticeStepId;
  round: PracticeRound;
  /** `guided` has one action; `read` is a screen to read; `call` is a Your call beat; `turn` is unguided. */
  kind: 'guided' | 'read' | 'call' | 'turn';
  /** Practice passes the step scans, from the persona bible. */
  passes: readonly PersonaId[];
  /** The verdict the step's scan gives; `null` where nothing is scanned. */
  verdict: VerdictRef | null;
  actions: readonly StepAction[];
  /** The checked beats in order; empty for a one-beat step. The step ends on the last beat's exit. */
  beats: readonly StepBeat[];
  icon: string;
  exit: StepExit;
}

export function step(
  id: PracticeStepId,
  kind: PracticeStepDef['kind'],
  icon: string,
  exit: StepExit,
  passes: readonly PersonaId[] = [],
  verdict: VerdictRef | null = null,
  actions: readonly StepAction[] = ['scan'],
  beats: readonly StepBeat[] = [],
): PracticeStepDef {
  return {
    id,
    round: id.split('.')[0] as PracticeStepDef['round'],
    kind,
    passes,
    verdict,
    actions,
    beats,
    icon,
    exit,
  };
}
