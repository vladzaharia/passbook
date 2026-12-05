import type {
  PracticeProgress,
  PracticeRound,
  PracticeRunKind,
  PracticeStepId,
  TrainingModuleId,
} from '../../../shared/contracts/scan-practice.ts';
import {
  PracticeChapterSchema,
  PracticeStepSchema,
} from '../../../shared/contracts/scan-practice.ts';
import type { PracticeStepDef } from '../../../shared/staff-training/round-types.ts';
import type { VerdictRef } from '../../../shared/staff-training/rule.ts';
import { canPractise, countsAsPractice } from './live-guard.ts';
import { logPracticeCode } from './log.ts';
import { currentStepDef, initialRun, reduce, resumePoint } from './machine.ts';
import { stepsFor } from './steps.ts';
import type { ProgressSync } from './sync.ts';
import { firstRealNote, rustyOffered } from './triggers.ts';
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
  /** Modules the org turned on: they add steps to the Scanner round. */
  modulesOn?: readonly TrainingModuleId[];
  seen?: { all(): Promise<Set<string>>; mark(reason: string): Promise<void> };
}

export function createPracticeStore(deps: PracticeStoreDeps) {
  let run = initialRun();
  let d = deps;
  let mode = deps.mode;
  let stored: PracticeProgress | undefined;
  let allRows: readonly PracticeProgress[] = [];
  let seen = new Set<string>();
  let note: string | null = null;
  let snap: PracticeSnapshot;
  const listeners = new Set<() => void>();

  /** Continue practice from the server's row, counted like `startRun` counts. */
  function storedContinue(): PracticeSnapshot['continueAt'] {
    if (!stored || stored.run === null) return null;
    const chapter = PracticeChapterSchema.safeParse(stored.chapter);
    if (stored.run === 'chapter' && !chapter.success) return null;
    const steps = stepsFor(stored.run, stored.round, d.modulesOn, chapter.data);
    const at = resumePoint(stored, steps);
    return at && { round: stored.round, stepNumber: at.index + 1, stepCount: steps.length };
  }

  /** Continue from the run that just ended; the same round, kind and chapter, and its step still in `steps`. */
  function localResume(
    o: { round: PracticeRound; run: PracticeRunKind; chapter?: TrainingModuleId },
    steps: readonly PracticeStepId[],
  ) {
    const same = run.round === o.round && run.run === o.run && run.chapter === (o.chapter ?? null);
    if (!same || run.status === 'idle' || run.status === 'finished') return null;
    const id = run.steps[run.index];
    const index = id === undefined ? -1 : steps.indexOf(id);
    if (index < 0) return null;
    const keep = (ids: readonly PracticeStepId[]) => ids.filter((x) => steps.includes(x));
    return { index, stepsDone: keep(run.stepsDone), skipped: keep(run.skipped) };
  }

  function build(): PracticeSnapshot {
    const step = currentStepDef(run);
    const turnLeft =
      step?.kind === 'turn' && step.exit === 'count_or_time' ? TURN_SCANS - run.turnScans : null;
    const continueAt =
      run.status === 'ended' || run.idle
        ? run.round && { round: run.round, stepNumber: run.index + 1, stepCount: run.steps.length }
        : storedContinue();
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
      rusty: rustyOffered(d.lastShiftAt ?? null, d.now()),
      firstRealNote: note,
      endedBy: run.endedBy,
    };
  }
  snap = build();

  function publish() {
    const next = build();
    // Nothing changed (a Live session, a repeated dependency): keep the snapshot and wake nobody.
    if (JSON.stringify(next) === JSON.stringify(snap)) return;
    snap = next;
    for (const l of listeners) l();
  }

  /** Steps done in any round, from the server rows. */
  function rowsDone(): PracticeStepId[] {
    return allRows
      .flatMap((r) => r.stepsDone)
      .flatMap((x) => {
        const p = PracticeStepSchema.safeParse(x);
        return p.success ? [p.data] : [];
      });
  }

  function dispatch(e: PracticeEvent) {
    const out = reduce(run, e);
    run = out.state;
    // A finished run is no longer a point to continue from, whatever the server row still says.
    if (run.status === 'finished') stored = undefined;
    for (const u of out.updates)
      d.sync.send(u).catch(() => logPracticeCode('scan.practice_enqueue_failed', { kind: u.kind }));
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
      const steps: PracticeStepId[] = stepsFor(
        o.run,
        o.round,
        o.modulesOn ?? d.modulesOn,
        o.chapter,
      );
      const resume = o.resume ? (localResume(o, steps) ?? resumePoint(stored, steps)) : null;
      dispatch({
        type: 'start',
        round: o.round,
        run: o.run,
        steps,
        chapter: o.chapter,
        mode,
        now: d.now(),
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
      dispatch({ type: 'scan', inKit: d.inKit(code), mode, now: d.now() });
    },
    /** A verdict showed. Returns the reason to note once it clears, if it is a first real one. */
    verdictShown(code: string, verdict: VerdictRef): string | null {
      const real = !countsAsPractice(mode, d.inKit(code));
      const stepsDone = [...run.stepsDone, ...rowsDone()];
      const reason = firstRealNote({ real, verdict, stepsDone, seen });
      if (reason) {
        seen = new Set([...seen, reason]);
        note = reason;
        publish();
      }
      return reason;
    },
    dismissNote() {
      const reason = note;
      note = null;
      if (reason)
        d.seen?.mark(reason).catch(() => logPracticeCode('scan.practice_seen_failed', { reason }));
      publish();
    },
    /** Stored progress from the server, for Continue practice. */
    hydrate(rows: readonly PracticeProgress[], round?: PracticeRound) {
      allRows = rows;
      // Without a round, the most recently touched unfinished run, whichever round it is in.
      stored = round
        ? rows.find((r) => r.round === round)
        : rows
            .filter((r) => r.run !== null && r.state !== 'practised')
            .sort((a, b) => b.updatedAt - a.updatedAt)[0];
      publish();
    },
    async loadSeen() {
      seen = (await d.seen?.all()) ?? new Set();
    },
    /** The consumer's inputs changed (Switch staff, a new `lastShiftAt`, the kit, the session mode). */
    setDeps(next: Partial<PracticeStoreDeps>) {
      const changed = (Object.keys(next) as (keyof PracticeStoreDeps)[]).some(
        (k) => next[k] !== d[k],
      );
      d = { ...d, ...next };
      if (next.mode && next.mode !== mode) {
        mode = next.mode;
        dispatch({ type: 'session', mode });
      } else if (changed) publish();
    },
  };
}

export type PracticeStore = ReturnType<typeof createPracticeStore>;
