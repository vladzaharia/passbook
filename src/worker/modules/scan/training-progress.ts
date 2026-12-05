import type { ScanRole } from '../../../shared/contracts/scan.ts';
import {
  PRACTICE_ROUND_IDS,
  type PracticeProgress,
  type PracticeProgressUpdate,
  type PracticeRound,
} from '../../../shared/contracts/scan-practice.ts';
import { STEP_BY_ID } from '../../../shared/staff-training/rounds.ts';

/** The roles whose ceiling needs a round: Door scans, Desk also works the Desk, Manager also approves. Kiosk is never needed. */
export const NEEDED_BY: Record<PracticeRound, readonly ScanRole[]> = {
  scanner: ['door', 'desk', 'manager'],
  desk: ['desk', 'manager'],
  approval: ['manager'],
  kiosk: [],
};
export const neededRounds = (role: ScanRole): readonly PracticeRound[] =>
  PRACTICE_ROUND_IDS.filter((r) => NEEDED_BY[r].includes(role));

/** The step must belong to its round: a Scanner row never holds a Desk step. */
export function stepBelongsTo(round: PracticeRound, step: string): boolean {
  return step.startsWith(`${round}.`) && step in STEP_BY_ID;
}

export const emptyProgress = (
  staffId: string,
  round: PracticeRound,
  now: number,
): PracticeProgress => ({
  staffId,
  round,
  state: 'not_started',
  run: null,
  currentStep: null,
  chapter: null,
  stepsDone: [],
  kitEdition: null, // Nothing exposes a setup's kit edition until SK2 stores one; set it at run_start then.
  practisedAt: null,
  updatedAt: now,
});

const pushUnique = (steps: readonly string[], step: string) =>
  steps.includes(step) ? [...steps] : [...steps, step];

/**
 * The progress after one thing happened in practice. `currentStep` is the last step the person reached;
 * the client resumes from it. A finished round stays Practised through later runs and chapters. The client
 * resends queued updates after a lost response, so repeating the latest update changes nothing but `updatedAt`.
 */
export function applyUpdate(
  prev: PracticeProgress,
  update: PracticeProgressUpdate,
  now: number,
): PracticeProgress {
  const next = { ...prev, updatedAt: now };
  const started = prev.state === 'practised' ? 'practised' : 'in_progress';
  switch (update.kind) {
    case 'run_start':
      return {
        ...next,
        state: started,
        run: update.run,
        currentStep: null,
        chapter: null,
        stepsDone: [],
      };
    case 'step_done':
      return {
        ...next,
        state: started,
        run: prev.run ?? 'round',
        currentStep: update.step,
        stepsDone: pushUnique(prev.stepsDone, update.step),
      };
    case 'call_answered':
      return { ...next, state: started, run: prev.run ?? 'round', currentStep: update.step };
    case 'chapter_start':
      return {
        ...next,
        state: started,
        run: 'chapter',
        chapter: update.chapter,
        currentStep: null,
        stepsDone: [],
      };
    case 'chapter_reset':
      return { ...next, chapter: update.chapter, currentStep: null, stepsDone: [] };
    case 'round_complete':
      return {
        ...next,
        state: 'practised',
        run: null,
        currentStep: null,
        chapter: null,
        stepsDone: [],
        practisedAt: prev.practisedAt ?? now,
      };
  }
}
