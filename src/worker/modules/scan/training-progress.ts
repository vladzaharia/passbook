import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type {
  PracticeProgress,
  PracticeProgressUpdate,
  PracticeRound,
} from '../../../shared/contracts/scan-practice.ts';

/** Rounds a role's ceiling needs: Door scans, Desk also works the Desk, Manager also approves. */
const NEEDED: Record<ScanRole, readonly PracticeRound[]> = {
  door: ['scanner'],
  desk: ['scanner', 'desk'],
  manager: ['scanner', 'desk', 'approval'],
};
export const neededRounds = (role: ScanRole): readonly PracticeRound[] => NEEDED[role];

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
  kitEdition: null,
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
