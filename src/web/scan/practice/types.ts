import type {
  PracticeProgressUpdate,
  PracticeRound,
  PracticeRunKind,
  PracticeStepId,
  TrainingModuleId,
} from '../../../shared/contracts/scan-practice.ts';
import type { StepExit } from '../../../shared/staff-training/round-types.ts';

export type CallAnswer = 'let_in' | 'not_let_in';
export type SessionMode = 'live' | 'test';

/** Why a run ended on its own (spec §3.1 exit rules), or by the trainee. */
export type EndReason =
  | 'foreign_code'
  | 'left_screen'
  | 'session_ended'
  | 'switch_staff'
  | 'sign_in'
  | 'approval_request'
  | 'live_session'
  | 'user_end';

export type RunStatus = 'idle' | 'running' | 'paused' | 'finished' | 'ended';

/** Unguided "Your turn" steps end on this many scans, or after this long. */
export const TURN_SCANS = 4;
export const TURN_MS = 120_000;

export interface RunState {
  status: RunStatus;
  round: PracticeRound | null;
  run: PracticeRunKind | null;
  chapter: TrainingModuleId | null;
  /** Step ids of this run, in order. */
  steps: readonly PracticeStepId[];
  index: number;
  /** Beats ticked on the current step. */
  beatsDone: number;
  /** Scans counted on a Your turn step. */
  turnScans: number;
  turnStartedAt: number | null;
  stepsDone: readonly PracticeStepId[];
  skipped: readonly PracticeStepId[];
  /** The answer to the last Your call step, for its consequence line. */
  lastAnswer: CallAnswer | null;
  lastActivityAt: number;
  /** When the run was paused; the Your turn clock resumes from here. */
  pausedAt: number | null;
  /** Two minutes without activity: the Start card offers Continue practice. */
  idle: boolean;
  /** An unsaved note or an open PIN dialog: the coach waits, nothing interrupts. */
  busy: boolean;
  pendingEnd: EndReason | null;
  endedBy: EndReason | null;
}

export type PracticeEvent =
  | {
      type: 'start';
      round: PracticeRound;
      run: PracticeRunKind;
      steps: readonly PracticeStepId[];
      chapter?: TrainingModuleId;
      mode: SessionMode;
      now: number;
      /** Continue from here: no `run_start` is sent. */
      resume?: {
        index: number;
        stepsDone: readonly PracticeStepId[];
        skipped?: readonly PracticeStepId[];
      };
    }
  | { type: 'exit'; exit: StepExit; now: number }
  | { type: 'answer'; answer: CallAnswer; now: number }
  /** A code was read. `inKit` is true for a practice-kit code; `mode` is the session's. */
  | { type: 'scan'; inKit: boolean; mode: SessionMode; now: number }
  | { type: 'tick'; now: number }
  | { type: 'busy'; on: boolean; now: number }
  | { type: 'interrupt'; reason: Exclude<EndReason, 'foreign_code' | 'live_session' | 'user_end'> }
  | { type: 'session'; mode: SessionMode }
  | { type: 'skip'; now: number }
  | { type: 'pause'; now: number }
  | { type: 'resume'; now: number }
  | { type: 'resetChapter'; now: number }
  | { type: 'end' };

export interface Step {
  state: RunState;
  /** Updates for the server, in order. */
  updates: PracticeProgressUpdate[];
}
