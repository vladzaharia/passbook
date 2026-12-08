import { describe, expect, it } from 'vitest';
import { BRIGHTNESS_ERRORS } from '@/shared/contracts/screen-brightness.ts';
import type { BrightnessDraft } from './brightness-editor.tsx';
import { brightnessProblem } from './brightness-problem.ts';

const ok: BrightnessDraft = {
  mode: 'auto',
  ready: 80,
  idle: 35,
  fixed: 60,
  idleAfterMin: 10,
  sleep: [],
} as BrightnessDraft;

describe('brightnessProblem', () => {
  it('accepts a valid draft', () => expect(brightnessProblem(ok)).toBeUndefined());
  it('rejects idle above ready', () =>
    expect(brightnessProblem({ ...ok, idle: 90 })).toBe(BRIGHTNESS_ERRORS.idleAboveReady));
  it('rejects an empty window day list', () =>
    expect(brightnessProblem({ ...ok, sleep: [{ days: [], from: '22:00', to: '06:00' }] })).toBe(
      'Pick a day for each window.',
    ));
  it('rejects equal times', () =>
    expect(brightnessProblem({ ...ok, sleep: [{ days: [1], from: '22:00', to: '22:00' }] })).toBe(
      BRIGHTNESS_ERRORS.sleepSameTime,
    ));
});
