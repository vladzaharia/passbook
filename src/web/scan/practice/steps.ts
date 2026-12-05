import type {
  PracticeRound,
  PracticeRunKind,
  PracticeStepId,
  TrainingModuleId,
} from '../../../shared/contracts/scan-practice.ts';
import { ROUNDS, STEP_BY_ID, scannerRoundSteps } from '../../../shared/staff-training/rounds.ts';

export { STEP_BY_ID };

/** The "Practice · 1 min" refresher: Yellow, Your call, Red, Grey. */
export const RUSTY_STEPS: readonly PracticeStepId[] = [
  'scanner.yellow',
  'scanner.your_call',
  'scanner.red',
  'scanner.grey',
];

/** "One more: Accepted passes · 30 s". */
export const ONE_MORE_STEPS: readonly PracticeStepId[] = ['desk.accepted'];

/**
 * The Desk's chapter 7 teaches the Accepted passes wallet stack, which arrives with SK14.
 * Until then the Desk round has seven chapters and completes honestly; SK14 flips this and chapter 7 returns.
 */
export const DESK_ACCEPTED_BUILT = false;

/** The step ids of a run: the round, a More practice chapter, Rusty or One more. */
export function stepsFor(
  run: PracticeRunKind,
  round: PracticeRound,
  modulesOn: readonly TrainingModuleId[] = [],
  chapter?: TrainingModuleId,
): PracticeStepId[] {
  if (run === 'rusty') return [...RUSTY_STEPS];
  if (run === 'one_more') return [...ONE_MORE_STEPS];
  if (run === 'chapter') {
    if (!chapter) throw new Error('A chapter run names its chapter.');
    if (chapter === 'approval') return ROUNDS.approval.map((s) => s.id);
    const own = scannerRoundSteps([chapter]).filter((s) => s.id.startsWith('scanner.m_'));
    return own.map((s) => s.id);
  }
  if (round === 'scanner') return scannerRoundSteps(modulesOn).map((s) => s.id);
  return ROUNDS[round]
    .map((s) => s.id)
    .filter((id) => DESK_ACCEPTED_BUILT || id !== 'desk.accepted');
}
