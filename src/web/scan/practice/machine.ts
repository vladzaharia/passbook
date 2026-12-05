import {
  type PracticeProgress,
  type PracticeProgressUpdate,
  type PracticeRound,
  type PracticeStepId,
  PracticeStepSchema,
  TRAINING_LIMITS,
} from '../../../shared/contracts/scan-practice.ts';
import type { PracticeStepDef } from '../../../shared/staff-training/round-types.ts';
import { canPractise, countsAsPractice } from './live-guard.ts';
import { STEP_BY_ID } from './steps.ts';
import {
  type EndReason,
  type PracticeEvent,
  type RunState,
  type Step,
  TURN_MS,
  TURN_SCANS,
} from './types.ts';

export const initialRun = (): RunState => ({
  status: 'idle',
  round: null,
  run: null,
  chapter: null,
  steps: [],
  index: 0,
  beatsDone: 0,
  turnScans: 0,
  turnStartedAt: null,
  stepsDone: [],
  skipped: [],
  lastAnswer: null,
  lastActivityAt: 0,
  pausedAt: null,
  idle: false,
  busy: false,
  pendingEnd: null,
  endedBy: null,
});

export const currentStepDef = (s: RunState): PracticeStepDef | null =>
  s.status === 'running' || s.status === 'paused'
    ? (STEP_BY_ID[s.steps[s.index] as PracticeStepId] ?? null)
    : null;

const none = (state: RunState): Step => ({ state, updates: [] });

function end(s: RunState, reason: EndReason): Step {
  if (s.status !== 'running' && s.status !== 'paused') return none(s);
  return none({ ...s, status: 'ended', endedBy: reason, pendingEnd: null, idle: false });
}

/** Moves past the current step; `done` also records it as done and tells the server. */
function advance(s: RunState, now: number, done: boolean, extra: PracticeProgressUpdate[]): Step {
  const round = s.round as PracticeRound;
  const id = s.steps[s.index] as PracticeStepId;
  const updates = [...extra];
  if (done) updates.push({ kind: 'step_done', round, step: id });
  const stepsDone = done ? [...s.stepsDone, id] : s.stepsDone;
  const skipped = done ? s.skipped : [...s.skipped, id];
  const base = { ...s, stepsDone, skipped, beatsDone: 0, turnScans: 0, lastActivityAt: now };
  if (s.index + 1 >= s.steps.length) {
    // Every step done, also across a resume: a skipped step keeps the round open.
    const all = s.steps.every((x) => stepsDone.includes(x));
    if (s.run === 'round' && all) updates.push({ kind: 'round_complete', round });
    return { state: { ...base, status: 'finished', turnStartedAt: null }, updates };
  }
  const next = STEP_BY_ID[s.steps[s.index + 1] as PracticeStepId];
  return {
    state: {
      ...base,
      index: s.index + 1,
      turnStartedAt: next?.kind === 'turn' ? now : null,
    },
    updates,
  };
}

function start(e: Extract<PracticeEvent, { type: 'start' }>): Step {
  if (!canPractise(e.mode) || e.steps.length === 0) {
    return none({ ...initialRun(), status: 'ended', endedBy: 'live_session' });
  }
  const index = e.resume?.index ?? 0;
  const first = STEP_BY_ID[e.steps[index] as PracticeStepId];
  const state: RunState = {
    ...initialRun(),
    status: 'running',
    round: e.round,
    run: e.run,
    chapter: e.chapter ?? null,
    steps: e.steps,
    index,
    stepsDone: e.resume?.stepsDone ?? [],
    skipped: e.resume?.skipped ?? [],
    turnStartedAt: first?.kind === 'turn' ? e.now : null,
    lastActivityAt: e.now,
  };
  const updates: PracticeProgressUpdate[] = [];
  if (!e.resume) {
    updates.push({ kind: 'run_start', round: e.round, run: e.run });
    if (e.chapter) updates.push({ kind: 'chapter_start', round: e.round, chapter: e.chapter });
  }
  return { state, updates };
}

/** A real check passed (the beat's own exit): ticks the next beat, or ends the step. */
function exit(s: RunState, def: PracticeStepDef, e: { exit: string; now: number }): Step {
  if (def.kind === 'call') return none(s);
  const beat = def.beats[s.beatsDone];
  if (beat) {
    if (beat.exit !== e.exit) return none(s);
    if (s.beatsDone + 1 < def.beats.length) {
      return none({ ...s, beatsDone: s.beatsDone + 1, lastActivityAt: e.now, idle: false });
    }
    return advance({ ...s, idle: false }, e.now, true, []);
  }
  if (def.exit !== e.exit || def.exit === 'count_or_time') return none(s);
  return advance({ ...s, idle: false }, e.now, true, []);
}

export function reduce(s: RunState, e: PracticeEvent): Step {
  if (e.type === 'start') return start(e);
  if (e.type === 'session') {
    return e.mode === 'live' ? end(s, 'live_session') : none(s);
  }
  if (e.type === 'end') return end(s, 'user_end');
  if (e.type === 'interrupt') {
    if (s.busy && (s.status === 'running' || s.status === 'paused')) {
      return none({ ...s, pendingEnd: e.reason });
    }
    return end(s, e.reason);
  }
  if (e.type === 'busy') {
    const next = { ...s, busy: e.on, lastActivityAt: e.now };
    return e.on || !s.pendingEnd ? none(next) : end(next, s.pendingEnd);
  }
  if (e.type === 'pause')
    return s.status === 'running' ? none({ ...s, status: 'paused', pausedAt: e.now }) : none(s);
  // A code outside the kit, or any Live scan, ends a paused run too.
  if (e.type === 'scan' && s.status === 'paused' && !countsAsPractice(e.mode, e.inKit))
    return end(s, e.mode === 'live' ? 'live_session' : 'foreign_code');
  if (e.type === 'resume') {
    if (s.status !== 'paused') return none(s);
    // The Your turn clock stops while paused.
    const turnStartedAt =
      s.turnStartedAt !== null && s.pausedAt !== null
        ? s.turnStartedAt + (e.now - s.pausedAt)
        : s.turnStartedAt;
    return none({
      ...s,
      status: 'running',
      idle: false,
      lastActivityAt: e.now,
      turnStartedAt,
      pausedAt: null,
    });
  }
  if (e.type === 'tick') {
    if (s.status !== 'running') return none(s);
    const def = currentStepDef(s);
    if (def?.kind === 'turn' && def.exit === 'count_or_time' && s.turnStartedAt !== null) {
      if (e.now - s.turnStartedAt >= TURN_MS) return advance(s, e.now, true, []);
    }
    const idle = e.now - s.lastActivityAt >= TRAINING_LIMITS.idleMs;
    return idle === s.idle ? none(s) : none({ ...s, idle });
  }
  if (s.status !== 'running') return none(s);
  const def = currentStepDef(s);
  if (!def) return none(s);
  switch (e.type) {
    case 'scan': {
      if (!countsAsPractice(e.mode, e.inKit))
        return end(s, e.mode === 'live' ? 'live_session' : 'foreign_code');
      const touched = { ...s, lastActivityAt: e.now, idle: false };
      if (def.kind !== 'turn' || def.exit !== 'count_or_time') return none(touched);
      const turnScans = s.turnScans + 1;
      return turnScans >= TURN_SCANS
        ? advance(touched, e.now, true, [])
        : none({ ...touched, turnScans });
    }
    case 'exit':
      return exit(s, def, e);
    case 'answer':
      if (def.kind !== 'call') return none(s);
      return advance({ ...s, lastAnswer: e.answer, idle: false }, e.now, true, [
        { kind: 'call_answered', round: s.round as PracticeRound, step: def.id, answer: e.answer },
      ]);
    case 'skip':
      return advance({ ...s, idle: false }, e.now, false, []);
    case 'resetChapter': {
      if (!s.chapter) return none(s);
      return {
        state: {
          ...s,
          index: 0,
          beatsDone: 0,
          turnScans: 0,
          stepsDone: [],
          skipped: [],
          lastActivityAt: e.now,
          idle: false,
          turnStartedAt: STEP_BY_ID[s.steps[0] as PracticeStepId]?.kind === 'turn' ? e.now : null,
        },
        updates: [{ kind: 'chapter_reset', round: s.round as PracticeRound, chapter: s.chapter }],
      };
    }
    default:
      return none(s);
  }
}

/** Where to continue from a stored progress row; `null` when it has no run or its step is not in this run. */
export function resumePoint(
  progress: PracticeProgress | undefined,
  steps: readonly PracticeStepId[],
): { index: number; stepsDone: PracticeStepId[] } | null {
  if (!progress || progress.run === null || progress.state === 'practised') return null;
  const current = PracticeStepSchema.safeParse(progress.currentStep);
  if (!current.success) return null;
  const index = steps.indexOf(current.data);
  if (index < 0) return null;
  const stepsDone = progress.stepsDone
    .map((x) => PracticeStepSchema.safeParse(x))
    .flatMap((r) => (r.success && steps.includes(r.data) ? [r.data] : []));
  return { index, stepsDone };
}
