import type { TourStep } from '../../../../shared/tours/types.ts';

/**
 * The tour as data: which step, whether its target is being looked for or shown, and whether a
 * foreign dialog hides it. Pure, so every transition is tested without a page.
 */
export interface TourState {
  tourId: string | null;
  steps: readonly TourStep[];
  /** Steps used in place of one whose target is missing, by the missing step's target. */
  fallbacks: Readonly<Record<string, TourStep>>;
  index: number;
  /** `seeking`: route and target are being resolved; `showing`: the card is up. */
  phase: 'idle' | 'seeking' | 'showing';
  /** Which way the last move went, so a missing target is passed in the same direction. */
  dir: 1 | -1;
  /** A dialog the tour did not open is up. */
  hidden: boolean;
  /** Steps whose target never appeared. */
  skipped: readonly number[];
  /** How the last tour ended; `quiet` means too few steps were reachable to count as seen. */
  outcome: 'done' | 'dismissed' | 'quiet' | null;
}

export type TourAction =
  | {
      type: 'start';
      tourId: string;
      steps: readonly TourStep[];
      fallbacks?: Readonly<Record<string, TourStep>>;
      at?: number;
    }
  | { type: 'found' }
  | { type: 'missing' }
  | { type: 'next' }
  | { type: 'back' }
  /** A `do` step's target was used, or its Skip step pressed. */
  | { type: 'advance' }
  | { type: 'end' }
  | { type: 'modal'; open: boolean }
  | { type: 'reset' };

export const IDLE: TourState = {
  tourId: null,
  steps: [],
  fallbacks: {},
  index: 0,
  phase: 'idle',
  dir: 1,
  hidden: false,
  skipped: [],
  outcome: null,
};

/** Fewer reachable steps than this and the tour is not worth recording as seen. */
const MIN_REACHABLE = 2;

function finish(s: TourState): TourState {
  const reachable = s.steps.length - s.skipped.length;
  return { ...IDLE, outcome: reachable < MIN_REACHABLE ? 'quiet' : 'done' };
}

function go(s: TourState, from: number, dir: 1 | -1): TourState {
  let i = from;
  while (i >= 0 && i < s.steps.length && s.skipped.includes(i)) i += dir;
  if (i >= s.steps.length) return finish(s);
  if (i < 0) return s.phase === 'idle' ? s : { ...s, phase: 'showing' };
  return { ...s, index: i, dir, phase: 'seeking' };
}

export function tourReducer(s: TourState, a: TourAction): TourState {
  if (a.type === 'start') {
    if (a.steps.length === 0) return { ...IDLE, outcome: 'quiet' };
    const at = Math.min(Math.max(a.at ?? 0, 0), a.steps.length - 1);
    return {
      ...IDLE,
      tourId: a.tourId,
      steps: a.steps,
      fallbacks: a.fallbacks ?? {},
      index: at,
      phase: 'seeking',
    };
  }
  if (a.type === 'reset') return IDLE;
  if (s.phase === 'idle') return s;
  switch (a.type) {
    case 'found':
      return s.phase === 'seeking' ? { ...s, phase: 'showing' } : s;
    case 'missing': {
      if (s.phase !== 'seeking') return s;
      const step = s.steps[s.index];
      const fallback = step ? s.fallbacks[step.target] : undefined;
      if (fallback) {
        const steps = s.steps.map((x, i) => (i === s.index ? fallback : x));
        return { ...s, steps, fallbacks: {} };
      }
      const skipped = [...s.skipped, s.index];
      const next = { ...s, skipped };
      if (s.steps.length - skipped.length < MIN_REACHABLE) return { ...IDLE, outcome: 'quiet' };
      const moved = go(next, s.index + s.dir, s.dir);
      // Backing into a missing first step: carry on forward instead.
      return moved.phase === 'showing' && moved.index === s.index
        ? go(next, s.index + 1, 1)
        : moved;
    }
    case 'next':
    case 'advance':
      return go(s, s.index + 1, 1);
    case 'back': {
      const back = go(s, s.index - 1, -1);
      return back.index === s.index ? s : back;
    }
    case 'end':
      return { ...IDLE, outcome: 'dismissed' };
    case 'modal':
      return s.hidden === a.open ? s : { ...s, hidden: a.open };
    default:
      return s;
  }
}

/** The step's place among the reachable ones: `2 of 5`. */
export function position(s: TourState): { n: number; m: number } {
  const before = s.skipped.filter((i) => i < s.index).length;
  return { n: s.index - before + 1, m: s.steps.length - s.skipped.length };
}

/** Whether Back has a step to go to. */
export function canGoBack(s: TourState): boolean {
  for (let i = s.index - 1; i >= 0; i--) if (!s.skipped.includes(i)) return true;
  return false;
}

export function isLast(s: TourState): boolean {
  for (let i = s.index + 1; i < s.steps.length; i++) if (!s.skipped.includes(i)) return false;
  return true;
}
