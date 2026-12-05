import { describe, expect, it } from 'vitest';
import type { TourStep } from '../../../../shared/tours/types.ts';
import {
  canGoBack,
  IDLE,
  isLast,
  position,
  type TourAction,
  type TourState,
  tourReducer,
} from './machine.ts';

const step = (target: string, kind: TourStep['kind'] = 'point'): TourStep => ({
  target,
  kind,
  title: target,
  body: `${target}.`,
});
const STEPS = [step('a'), step('b'), step('c'), step('d'), step('e', 'do')];

const run = (actions: TourAction[], from: TourState = IDLE) => actions.reduce(tourReducer, from);
const started = (at?: number) =>
  run([{ type: 'start', tourId: 't', steps: STEPS, at }, { type: 'found' }]);

describe('tourReducer', () => {
  it('starts seeking the first step, then shows it once found', () => {
    const s = run([{ type: 'start', tourId: 't', steps: STEPS }]);
    expect(s).toMatchObject({ tourId: 't', index: 0, phase: 'seeking' });
    expect(tourReducer(s, { type: 'found' }).phase).toBe('showing');
  });

  it('resumes at a stored step', () => {
    expect(started(2).index).toBe(2);
    expect(started(99).index).toBe(4);
  });

  it('moves next and back, and back stops at the first step', () => {
    const s = run([{ type: 'next' }, { type: 'found' }], started());
    expect(s.index).toBe(1);
    const b = run([{ type: 'back' }, { type: 'found' }], s);
    expect(b.index).toBe(0);
    expect(tourReducer(b, { type: 'back' })).toBe(b);
  });

  it('finishes as done after the last step', () => {
    const s = run([{ type: 'next' }], started(4));
    expect(s).toMatchObject({ phase: 'idle', outcome: 'done', tourId: null });
  });

  it('advances a do step when its target is used or skipped', () => {
    const s = run([{ type: 'advance' }], started(3));
    expect(s).toMatchObject({ index: 4, phase: 'seeking' });
  });

  it('ends early as dismissed', () => {
    expect(tourReducer(started(1), { type: 'end' })).toMatchObject({
      phase: 'idle',
      outcome: 'dismissed',
    });
  });

  it('skips a missing target forward and leaves it out of the count', () => {
    const s = run(
      [{ type: 'start', tourId: 't', steps: STEPS }, { type: 'found' }, { type: 'next' }],
      IDLE,
    );
    const skipped = run([{ type: 'missing' }, { type: 'found' }], s);
    expect(skipped.index).toBe(2);
    expect(position(skipped)).toEqual({ n: 2, m: 4 });
    const back = run([{ type: 'back' }], skipped);
    expect(back.index).toBe(0);
  });

  it('passes a missing target backwards when going back, forward from the first', () => {
    const atTwo = started(2);
    const back = run([{ type: 'back' }, { type: 'missing' }], atTwo);
    expect(back).toMatchObject({ index: 0, phase: 'seeking' });
    const first = run([{ type: 'back' }, { type: 'missing' }], back);
    expect(first.index).toBe(2);
  });

  it('uses a fallback step in place of a missing target', () => {
    const more = step('tours-button');
    const s = run([
      { type: 'start', tourId: 't', steps: STEPS, fallbacks: { e: more }, at: 4 },
      { type: 'missing' },
    ]);
    expect(s).toMatchObject({ index: 4, phase: 'seeking' });
    expect(s.steps[4]).toBe(more);
  });

  it('ends quietly when fewer than two steps are reachable', () => {
    const two = [step('a'), step('b')];
    const s = run([{ type: 'start', tourId: 't', steps: two }, { type: 'missing' }]);
    expect(s).toMatchObject({ phase: 'idle', outcome: 'quiet' });
    expect(run([{ type: 'start', tourId: 't', steps: [] }]).outcome).toBe('quiet');
  });

  it('hides while a foreign dialog is open and shows again after', () => {
    const hidden = tourReducer(started(), { type: 'modal', open: true });
    expect(hidden.hidden).toBe(true);
    expect(tourReducer(hidden, { type: 'modal', open: false }).hidden).toBe(false);
    expect(tourReducer(IDLE, { type: 'modal', open: true })).toBe(IDLE);
  });

  it('ignores found and missing outside seeking', () => {
    const s = started();
    expect(tourReducer(s, { type: 'missing' })).toBe(s);
    expect(tourReducer(IDLE, { type: 'next' })).toBe(IDLE);
  });

  it('reports back and last', () => {
    expect(canGoBack(started())).toBe(false);
    expect(canGoBack(started(1))).toBe(true);
    expect(isLast(started(4))).toBe(true);
    expect(isLast(started(3))).toBe(false);
    expect(position(started(3))).toEqual({ n: 4, m: 5 });
  });
});
