import type { PracticeStepId } from '../../../shared/contracts/scan-practice.ts';
import {
  COACH_COPY,
  OTHER_STEP_COPY,
  PERSONA_COPY,
  RULE_COPY,
  SCANNER_STEP_COPY,
} from '../../../shared/copy/scan-practice.ts';
import { SCANNER_STEP_VARIANTS } from '../../../shared/copy/scan-practice-steps.ts';
import type { PersonaId } from '../../../shared/staff-training/personas.ts';
import type { Platform } from '../operator/keys.ts';
import type { PracticeSnapshot } from '../practice/store.ts';
import type { CallAnswer } from '../practice/types.ts';
import { fill } from '../ui/copy.ts';
import { COACH_EXTRA_COPY } from './copy.ts';
import { DESK_CALL_LINES, DESK_VERBS, type DeskInput, platformKeys } from './desk-copy.ts';

export interface CoachView {
  stepId: PracticeStepId;
  kind: 'guided' | 'read' | 'call' | 'turn';
  /** "Step 3 of 11", or "Your turn · 3 left" on the unguided step. */
  counter: string;
  title: string;
  instruction: string;
  /** Your call's situation, on its own line under the instruction (Desk round). */
  scenario?: string;
  icon: string;
  beats: readonly { action: string; done: boolean }[];
  /** The practice passes the step scans, for the guide row. */
  passes: readonly { id: PersonaId; name: string }[];
  /** The read step's Next button. */
  next: boolean;
  call: boolean;
  /** What happened on the step before, until the first beat of this one ticks. */
  happened: { shape: string | null; lines: readonly string[] } | null;
}

/** The step before this one, for the What happened line. */
export interface StepBefore {
  id: PracticeStepId;
  answer: CallAnswer | null;
  /** The Your call verdict offered no Let in (an expired or not-overridable pass). */
  noLetIn?: boolean;
}

/** A step instruction shows the action to take, never a verdict shape: a filled shape means a verdict only (spec 5.1). */
const ACTION_ICON: Partial<Record<PracticeStepId, string>> = {
  'scanner.green': 'scan-line',
  'scanner.yellow': 'scan-line',
  'scanner.red': 'scan-line',
  'scanner.your_call': 'pointer',
  'scanner.wont_scan': 'hash',
  'scanner.grey': 'pointer',
  'approval.your_call': 'pointer',
};
const VERDICT_SHAPE: Partial<Record<PracticeStepId, string>> = {
  'scanner.green': 'verdict-in',
  'scanner.yellow': 'verdict-decide',
  'scanner.red': 'verdict-no',
  'scanner.your_call': 'verdict-decide',
  'scanner.grey': 'verdict-hold',
  // The held verdict: needs_approval is a yellow reason.
  'approval.ask': 'verdict-decide',
  'approval.your_call': 'verdict-decide',
  'desk.problems': 'verdict-decide',
};

const WORDS = { ...OTHER_STEP_COPY, ...SCANNER_STEP_COPY } as Record<
  string,
  { title: string; instruction: string; happened?: string }
>;

function happenedOf(before: StepBefore | null): CoachView['happened'] {
  if (!before) return null;
  const copy = WORDS[before.id];
  if (!copy?.happened) return null;
  const shape = VERDICT_SHAPE[before.id] ?? null;
  if (before.id === 'approval.your_call' && before.answer)
    return {
      shape,
      lines: [
        before.answer === 'let_in'
          ? COACH_EXTRA_COPY.approvalCallApproved
          : COACH_EXTRA_COPY.approvalCallClosed,
      ],
    };
  if (before.id === 'scanner.your_call' && before.answer)
    return {
      shape,
      lines: [
        before.answer === 'let_in'
          ? SCANNER_STEP_VARIANTS.yourCallLetIn
          : before.noLetIn
            ? SCANNER_STEP_VARIANTS.yourCallNoLetIn
            : SCANNER_STEP_VARIANTS.yourCallDone,
        RULE_COPY.decide.action,
      ],
    };
  if (before.id === 'desk.problems' && before.answer)
    return { shape, lines: [DESK_CALL_LINES[before.answer], copy.happened] };
  return { shape, lines: [copy.happened] };
}

const deskVerb = (
  id: PracticeStepId,
  input: DeskInput,
  platform?: Platform,
): string | undefined => {
  const text = DESK_VERBS[id]?.[input];
  return text && input === 'keys' ? platformKeys(text, platform) : text;
};

/** What the coach shows now, from the machine's snapshot. `scenario` fills Your call. */
export function coachView(
  snap: PracticeSnapshot,
  scenario: string,
  undoMinutes: number,
  before: StepBefore | null = null,
  input: DeskInput = 'keys',
  platform?: Platform,
): CoachView | null {
  const step = snap.step;
  if (!step || snap.run.status !== 'running') return null;
  const words = WORDS[step.id];
  if (!words) return null;
  // A turn that ends on one decision (Approval practice) has one left until it is made.
  const turn = snap.turnLeft ?? (step.kind === 'turn' ? 1 : null);
  const desk = deskVerb(step.id, input, platform);
  return {
    stepId: step.id,
    kind: step.kind,
    counter:
      step.kind === 'turn' && turn !== null && step.id !== 'desk.your_turn'
        ? fill(COACH_COPY.yourTurnLeft, { n: String(turn) })
        : fill(COACH_COPY.stepOf, { n: String(snap.stepNumber), total: String(snap.stepCount) }),
    title: words.title,
    instruction: fill(desk ?? words.instruction, {
      scenario,
      n: String(turn ?? undoMinutes),
      action: COACH_EXTRA_COPY.checkIn,
    }),
    ...(desk && step.kind === 'call' && scenario ? { scenario } : {}),
    icon: ACTION_ICON[step.id] ?? step.icon,
    beats: snap.beats,
    passes: step.passes.map((id) => ({ id, name: PERSONA_COPY[id] })),
    next: step.kind === 'read',
    call: step.kind === 'call',
    happened: snap.run.beatsDone === 0 ? happenedOf(before) : null,
  };
}
