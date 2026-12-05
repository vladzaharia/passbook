import type { SessionMode } from './types.ts';

/** A practice round runs only on a Test session. On a Live one the Practice item reads "Practice needs a test scanner." */
export const canPractise = (mode: SessionMode): boolean => mode === 'test';

/** A scan counts as practice only on a Test session and only for a practice-kit code. */
export const countsAsPractice = (mode: SessionMode, inKit: boolean): boolean =>
  mode === 'test' && inKit;
