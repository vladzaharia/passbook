import type {
  PracticeProgress,
  PracticeRound,
  PracticeRunKind,
  PracticeStepId,
  TrainingModuleId,
} from '../../../shared/contracts/scan-practice.ts';
import type { PracticeStepDef } from '../../../shared/staff-training/round-types.ts';
import type { VerdictRef } from '../../../shared/staff-training/rule.ts';
import { canPractise, countsAsPractice } from './live-guard.ts';
import { currentStepDef, initialRun, reduce, resumePoint } from './machine.ts';
import { stepsFor } from './steps.ts';
import type { ProgressSync } from './sync.ts';
import { firstRealNote, rustyOffered, type SeenNote } from './triggers.ts';
import {
  type EndReason,
  type PracticeEvent,
  type RunState,
  type SessionMode,
  TURN_SCANS,
} from './types.ts';

/** What the coach screens read: the run, the current step and what is left of it. */
export interface PracticeSnapshot {
  run: RunState;
  step: PracticeStepDef | null;
  /** 1-based, for "Step 3 of 11". */
  stepNumber: number;
  stepCount: number;
  /** The current step's checked beats and which are ticked. */
  beats: readonly { action: string; done: boolean }[];
  /** "Your turn · {n} left". */
  turnLeft: number | null;
  mode: SessionMode;
  /** False on a Live session: the Practice item reads "Practice needs a test scanner." */
  available: boolean;
  /** Start card: Continue practice (stored run or idle) and Rusty practice. */
  continueAt: { round: PracticeRound; stepNumber: number; stepCount: number } | null;
  rusty: boolean;
  /** A reason to note after a real verdict clears; `null` when none. */
  firstRealNote: string | null;
  endedBy: EndReason | null;
}

export interface PracticeStoreDeps {
  sync: Pick<ProgressSync, 'send'>;
  now: () => number;
  mode: SessionMode;
  /** True for a practice-kit code. */
  inKit: (code: string) => boolean;
  lastShiftAt?: number | null;
  seen?: { all(): Promise<Set<string>>; mark(reason: string): Promise<void> };
}

export function createPracticeStore(deps: PracticeStoreDeps) {
  let run = initialRun();
  let mode = deps.mode;
  let stored: PracticeProgress | undefined;
  let seen = new Set<string>();
  let note: string | null = null;
  let snap: PracticeSnapshot;
  const listeners = new Set<() => void>();

  function build(): PracticeSnapshot {
    const step = currentStepDef(run);
    const turnLeft =
      step?.kind === 'turn' && step.exit === 'count_or_time' ? TURN_SCANS - run.turnScans : null;
    const stored0 = stored && resumePoint(stored, stepsFor(stored.run ?? 'round', stored.round));
    const continueAt =
      run.status === 'ended' || run.idle
        ? run.round && { round: run.round, stepNumber: run.index + 1, stepCount: run.steps.length }
        : stored0 && stored
          ? {
              round: stored.round,
              stepNumber: stored0.index + 1,
              stepCount: stepsFor('round', stored.round).length,
            }
          : null;
    return {
      run,
      step,
      stepNumber: run.index + 1,
      stepCount: run.steps.length,
      beats: (step?.beats ?? []).map((b, i) => ({ action: b.action, done: i < run.beatsDone })),
      turnLeft,
      mode,
      available: canPractise(mode),
      continueAt: continueAt || null,
      rusty: rustyOffered(deps.lastShiftAt ?? null, deps.now()),
      firstRealNote: note,
      endedBy: run.endedBy,
    };
  }
  snap = build();

  function publish() {
    snap = build();
    for (const l of listeners) l();
  }

  function dispatch(e: PracticeEvent) {
    const out = reduce(run, e);
    run = out.state;
    for (const u of out.updates) void deps.sync.send(u);
    publish();
  }

  return {
    getSnapshot: () => snap,
    subscribe(l: () => void) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    dispatch,
    /** Start a run on a Test session; on Live it ends at once with `live_session`. */
    startRun(o: {
      round: PracticeRound;
      run: PracticeRunKind;
      modulesOn?: readonly TrainingModuleId[];
      chapter?: TrainingModuleId;
      resume?: boolean;
    }) {
      const steps: PracticeStepId[] = stepsFor(o.run, o.round, o.modulesOn, o.chapter);
      const resume = o.resume ? resumePoint(stored, steps) : null;
      dispatch({
        type: 'start',
        round: o.round,
        run: o.run,
        steps,
        chapter: o.chapter,
        mode,
        now: deps.now(),
        resume: resume ?? undefined,
      });
    },
    /** The session's mode changed (a Live switch ends a run). */
    setMode(next: SessionMode) {
      mode = next;
      dispatch({ type: 'session', mode: next });
    },
    /** A code was read. Counts as practice only on a Test session for a kit code. */
    scanned(code: string) {
      dispatch({ type: 'scan', inKit: deps.inKit(code), mode, now: deps.now() });
    },
    /** A verdict showed. Returns the reason to note once it clears, if it is a first real one. */
    verdictShown(code: string, verdict: VerdictRef): string | null {
      const real = !countsAsPractice(mode, deps.inKit(code));
      const reason = firstRealNote({ real, verdict, stepsDone: run.stepsDone, seen });
      if (reason) {
        seen = new Set([...seen, reason]);
        note = reason;
        void deps.seen?.mark(reason);
        publish();
      }
      return reason;
    },
    dismissNote() {
      note = null;
      publish();
    },
    /** Stored progress from the server, for Continue practice. */
    hydrate(rows: readonly PracticeProgress[], round: PracticeRound) {
      stored = rows.find((r) => r.round === round);
      publish();
    },
    async loadSeen() {
      seen = (await deps.seen?.all()) ?? new Set();
    },
  };
}

export type PracticeStore = ReturnType<typeof createPracticeStore>;
export type { SeenNote };
