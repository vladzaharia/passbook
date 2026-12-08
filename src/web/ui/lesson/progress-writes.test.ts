import { describe, expect, it } from 'vitest';
import type { LessonDefinition } from '../../../shared/tours/lesson-types.ts';
import { IDLE, type LessonState } from './machine.ts';
import { progressFor, rowAt } from './progress-writes.ts';

const def = { id: 'demo', version: 3 } as LessonDefinition;
const plan = [
  { steps: 2, blocked: false },
  { steps: 3, blocked: false },
];
const state = (over: Partial<LessonState>): LessonState => ({ ...IDLE, plan, ...over });
const ctx = null;

describe('rowAt', () => {
  it('uses the flat step index across chapters', () => {
    expect(rowAt(def, ctx, state({}), 'started', 1, 1)).toEqual({
      status: 'started',
      step: 3,
      chapter: 1,
      version: 3,
      context: null,
    });
  });
});

describe('progressFor', () => {
  it('writes started when a step is first looked for', () => {
    const next = state({ phase: 'seeking', chapter: 0, step: 0 });
    expect(progressFor(def, ctx, IDLE, next)?.status).toBe('started');
    expect(progressFor(def, ctx, state({ phase: 'passed', chapter: 0, step: 0 }), next)).toBeNull();
  });
  it('flags a fresh start, wherever the first reachable chapter is', () => {
    const next = state({ phase: 'seeking', chapter: 1, step: 0 });
    expect(progressFor(def, ctx, IDLE, next, true)?.restart).toBe(true);
    expect(progressFor(def, ctx, IDLE, next)?.restart).toBeUndefined();
  });
  it('writes nothing for a seek that did not move on', () => {
    const seeking = state({ phase: 'seeking', chapter: 0, step: 1 });
    expect(
      progressFor(def, ctx, state({ phase: 'blocked', chapter: 0, step: 1 }), seeking),
    ).toBeNull();
  });
  it('writes done at the end of the last chapter for an earned finish only', () => {
    const done = state({ phase: 'finished', outcome: 'done' });
    expect(progressFor(def, ctx, state({ phase: 'passed' }), done)).toEqual({
      status: 'done',
      step: 4,
      chapter: 1,
      version: 3,
      context: null,
    });
    expect(
      progressFor(
        def,
        ctx,
        state({ phase: 'passed' }),
        state({ phase: 'finished', outcome: 'quiet' }),
      ),
    ).toBeNull();
  });
  it('writes nothing in the steps in between', () => {
    expect(
      progressFor(def, ctx, state({ phase: 'seeking' }), state({ phase: 'step', chapter: 0 })),
    ).toBeNull();
  });
});
