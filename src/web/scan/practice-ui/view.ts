import type { PracticeStepId } from '../../../shared/contracts/scan-practice.ts';
import {
  COACH_COPY,
  OTHER_STEP_COPY,
  PERSONA_COPY,
  SCANNER_STEP_COPY,
} from '../../../shared/copy/scan-practice.ts';
import type { PersonaId } from '../../../shared/staff-training/personas.ts';
import type { PracticeSnapshot } from '../practice/store.ts';
import { fill } from '../ui/copy.ts';

export interface CoachView {
  stepId: PracticeStepId;
  kind: 'guided' | 'read' | 'call' | 'turn';
  /** "Step 3 of 11", or "Your turn · 3 left" on the unguided step. */
  counter: string;
  title: string;
  instruction: string;
  icon: string;
  beats: readonly { action: string; done: boolean }[];
  /** The practice passes the step scans, for the guide row. */
  passes: readonly { id: PersonaId; name: string }[];
  /** The read step's Next button. */
  next: boolean;
  call: boolean;
}

/** What the coach shows now, from the machine's snapshot. `scenario` fills Your call. */
export function coachView(
  snap: PracticeSnapshot,
  scenario: string,
  undoMinutes: number,
): CoachView | null {
  const step = snap.step;
  if (!step || snap.run.status !== 'running') return null;
  const words = (
    { ...OTHER_STEP_COPY, ...SCANNER_STEP_COPY } as Record<
      string,
      { title: string; instruction: string }
    >
  )[step.id];
  if (!words) return null;
  const turn = snap.turnLeft;
  return {
    stepId: step.id,
    kind: step.kind,
    counter:
      step.kind === 'turn' && turn !== null
        ? fill(COACH_COPY.yourTurnLeft, { n: String(turn) })
        : fill(COACH_COPY.stepOf, { n: String(snap.stepNumber), total: String(snap.stepCount) }),
    title: words.title,
    instruction: fill(words.instruction, {
      scenario,
      n: String(turn ?? undoMinutes),
      action: '',
    }),
    icon: step.icon,
    beats: snap.beats,
    passes: step.passes.map((id) => ({ id, name: PERSONA_COPY[id] })),
    next: step.kind === 'read',
    call: step.kind === 'call',
  };
}
