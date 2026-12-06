import type { TargetId } from '../../../shared/tours/lesson-types.ts';

/**
 * A lesson as data: which chapter and step, whether the control is being looked for or shown, and
 * why it stopped. Pure, so every transition is tested without a page. Chapters are the unit of
 * "not reachable": one blocked by a flag or a capability, or whose control is missing, is passed
 * over and the lesson goes on at the next reachable chapter.
 */
export type LessonPhase =
  | 'idle'
  | 'seeking'
  | 'step'
  | 'passed'
  | 'wrongTurn'
  | 'blocked'
  | 'paused'
  | 'finished';

/** What the machine needs of a chapter. `blocked` is resolved by the caller (flag, marker, capability). */
export interface ChapterPlan {
  steps: number;
  blocked: boolean;
}

/** A route the step was found on: the TanStack route id and its params. */
export interface RouteRef {
  id: string;
  params: Readonly<Record<string, string>>;
}

export interface LessonState {
  lessonId: string | null;
  plan: readonly ChapterPlan[];
  chapter: number;
  /** Index within the chapter. */
  step: number;
  phase: LessonPhase;
  /** Where the current step was found; Back returns here. */
  anchor: RouteRef | null;
  /** Chapters that ran to their last step. */
  done: readonly number[];
  /** Chapters whose control never appeared. */
  missed: readonly number[];
  /** Chapters the person moved past. */
  left: readonly number[];
  /** Steps the person skipped, as `chapter.step`. */
  skipped: readonly string[];
  /** Phase `blocked`: the missing control, and the chapter that comes next. */
  lack: { need: TargetId; next: number | null } | null;
  /** Counts up on every passed step. */
  tick: number;
  outcome: 'done' | 'quiet' | null;
}

export type LessonAction =
  | {
      type: 'start';
      lessonId: string;
      plan: readonly ChapterPlan[];
      at?: { chapter: number; step?: number };
    }
  /** The control is on screen; from `blocked` it brings the chapter back. */
  | { type: 'found'; route: RouteRef }
  /** The control never appeared. */
  | { type: 'missing'; need: TargetId }
  /** The step's check is true. */
  | { type: 'passed' }
  /** Past a passed step. */
  | { type: 'advance' }
  /** Skip step; on a point step, Next. */
  | { type: 'skip' }
  /** Whether the person is still on the step's screen. */
  | { type: 'route'; ok: boolean }
  /** Back to the lesson's screen. */
  | { type: 'back' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'nextChapter' }
  | { type: 'reset' };

export const IDLE: LessonState = {
  lessonId: null,
  plan: [],
  chapter: 0,
  step: 0,
  phase: 'idle',
  anchor: null,
  done: [],
  missed: [],
  left: [],
  skipped: [],
  lack: null,
  tick: 0,
  outcome: null,
};

/** Fewer reachable steps than this and the lesson is not worth recording as seen (as in v1 tours). */
export const MIN_REACHABLE = 2;

const stepsOf = (plan: readonly ChapterPlan[], c: number) => plan[c]?.steps ?? 0;

const reachable = (s: LessonState, c: number) => !s.plan[c]?.blocked && !s.missed.includes(c);

/** The first reachable chapter after `from`, or null. */
export function nextReachable(s: LessonState, from: number): number | null {
  for (let c = from + 1; c < s.plan.length; c++) if (reachable(s, c)) return c;
  return null;
}

/** Steps a person can still meet: those of chapters not blocked and not missed. */
export function reachableSteps(s: LessonState): number {
  return s.plan.reduce((n, p, c) => (reachable(s, c) ? n + p.steps : n), 0);
}

function finish(s: LessonState): LessonState {
  // Skipped end to end (chapters left, none passed) is not done.
  const skippedAll = s.left.length > 0 && s.done.length === 0;
  const outcome = reachableSteps(s) < MIN_REACHABLE || skippedAll ? 'quiet' : 'done';
  return { ...s, phase: 'finished', anchor: null, lack: null, outcome };
}

function enter(s: LessonState, chapter: number, step: number): LessonState {
  return { ...s, chapter, step, phase: 'seeking', anchor: null, lack: null };
}

/** On to the next chapter, or the end when none is left. */
function toChapter(s: LessonState, from: number): LessonState {
  const next = nextReachable(s, from);
  return next === null ? finish(s) : enter(s, next, 0);
}

/** A chapter whose every step was skipped is left behind, not done. */
function closeChapter(s: LessonState): LessonState {
  const skipped = s.skipped.filter((k) => k.startsWith(`${s.chapter}.`)).length;
  return skipped >= stepsOf(s.plan, s.chapter)
    ? { ...s, left: [...s.left, s.chapter] }
    : { ...s, done: [...s.done, s.chapter] };
}

function after(s: LessonState): LessonState {
  if (s.step + 1 < stepsOf(s.plan, s.chapter)) return enter(s, s.chapter, s.step + 1);
  return toChapter(closeChapter(s), s.chapter);
}

const MOVING: readonly LessonPhase[] = ['seeking', 'step', 'wrongTurn'];

export function lessonReducer(s: LessonState, a: LessonAction): LessonState {
  if (a.type === 'start') {
    const base = { ...IDLE, lessonId: a.lessonId, plan: a.plan };
    if (reachableSteps(base) < MIN_REACHABLE) return finish(base);
    const at = Math.min(Math.max(a.at?.chapter ?? 0, 0), Math.max(a.plan.length - 1, 0));
    const chapter = reachable(base, at) ? at : nextReachable(base, at);
    if (chapter === null) return finish(base);
    const last = Math.max(stepsOf(a.plan, chapter) - 1, 0);
    const step = chapter === at ? Math.min(Math.max(a.at?.step ?? 0, 0), last) : 0;
    return enter(base, chapter, step);
  }
  if (a.type === 'reset') return IDLE;
  if (s.phase === 'idle' || s.phase === 'finished') return s;
  switch (a.type) {
    case 'found':
      if (s.phase === 'seeking') return { ...s, phase: 'step', anchor: a.route };
      // A slow page: the control turned up after the chapter was given up, so it comes back.
      if (s.phase === 'blocked' && s.lack) {
        const missed = s.missed.filter((c) => c !== s.chapter);
        return { ...s, phase: 'step', anchor: a.route, lack: null, missed };
      }
      return s;
    case 'missing': {
      if (s.phase !== 'seeking') return s;
      const missed = { ...s, missed: [...s.missed, s.chapter] };
      if (reachableSteps(missed) < MIN_REACHABLE) return finish(missed);
      return {
        ...missed,
        phase: 'blocked',
        lack: { need: a.need, next: nextReachable(missed, s.chapter) },
      };
    }
    case 'passed':
      return s.phase === 'step' ? { ...s, phase: 'passed', tick: s.tick + 1 } : s;
    case 'advance':
      return s.phase === 'passed' ? after(s) : s;
    case 'skip':
      return MOVING.includes(s.phase)
        ? after({ ...s, skipped: [...s.skipped, `${s.chapter}.${s.step}`] })
        : s;
    case 'route':
      if ((s.phase === 'step' || s.phase === 'seeking') && !a.ok)
        return { ...s, phase: 'wrongTurn' };
      return s.phase === 'wrongTurn' && a.ok ? { ...s, phase: 'seeking' } : s;
    case 'back':
      return s.phase === 'wrongTurn' ? { ...s, phase: 'seeking' } : s;
    case 'pause':
      return MOVING.includes(s.phase) ? { ...s, phase: 'paused' } : s;
    case 'resume':
      return s.phase === 'paused' ? { ...s, phase: 'seeking' } : s;
    case 'nextChapter': {
      if (s.phase === 'passed' && s.step + 1 >= stepsOf(s.plan, s.chapter)) return after(s);
      // A blocked chapter is already in `missed`; any other is left behind by choice.
      const left = s.phase === 'blocked' ? s.left : [...s.left, s.chapter];
      return toChapter({ ...s, left }, s.chapter);
    }
  }
}

/** The step's place among the reachable ones: `2 of 9`. */
export function position(s: LessonState): { n: number; of: number } {
  let before = 0;
  for (let c = 0; c < s.chapter; c++) if (reachable(s, c)) before += stepsOf(s.plan, c);
  return { n: before + s.step + 1, of: reachableSteps(s) };
}

export function chapterState(s: LessonState, c: number): 'done' | 'current' | 'todo' | 'skipped' {
  if (s.done.includes(c)) return 'done';
  if (!reachable(s, c) || s.left.includes(c)) return 'skipped';
  return c === s.chapter && s.phase !== 'finished' ? 'current' : 'todo';
}

/** The flat step index stored as progress: steps of every earlier chapter, blocked ones too. */
export function flatIndex(plan: readonly ChapterPlan[], chapter: number, step: number): number {
  let n = step;
  for (let c = 0; c < chapter; c++) n += stepsOf(plan, c);
  return n;
}

/** The chapter and step inside it for a stored flat index; an index past the end lands on the last step. */
export function locate(
  plan: readonly ChapterPlan[],
  flat: number,
): { chapter: number; step: number } {
  let rest = Math.max(flat, 0);
  for (let c = 0; c < plan.length; c++) {
    const steps = stepsOf(plan, c);
    if (rest < steps) return { chapter: c, step: rest };
    rest -= steps;
  }
  const last = Math.max(plan.length - 1, 0);
  return { chapter: last, step: Math.max(stepsOf(plan, last) - 1, 0) };
}
