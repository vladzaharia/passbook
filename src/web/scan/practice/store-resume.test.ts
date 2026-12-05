import { describe, expect, it } from 'vitest';
import type { PracticeProgress } from '../../../shared/contracts/scan-practice.ts';
import { createPracticeStore } from './store.ts';

const row = (o: Partial<PracticeProgress>): PracticeProgress => ({
  staffId: 's1',
  round: 'scanner',
  state: 'not_started',
  run: null,
  currentStep: null,
  chapter: null,
  stepsDone: [],
  kitEdition: null,
  practisedAt: null,
  updatedAt: 1,
  ...o,
});
const midApproval = row({
  round: 'approval',
  state: 'in_progress',
  run: 'round',
  currentStep: 'approval.pin',
  stepsDone: ['approval.ask'],
  updatedAt: 5,
});

function setup() {
  const store = createPracticeStore({
    sync: { send: async () => undefined },
    now: () => 1_000,
    mode: 'test',
    inKit: () => true,
  });
  return store;
}

describe('resume after a reload (every round)', () => {
  it('Continue points at the approval round left mid-round, with no round named', () => {
    const store = setup();
    store.hydrate([row({ updatedAt: 2 }), midApproval]);
    expect(store.getSnapshot().continueAt).toEqual({
      round: 'approval',
      stepNumber: 2,
      stepCount: 5,
    });
    store.startRun({ round: 'approval', run: 'round', resume: true });
    expect(store.getSnapshot().step?.id).toBe('approval.pin');
    expect(store.getSnapshot().run.stepsDone).toEqual(['approval.ask']);
  });

  it('the most recently touched unfinished round wins', () => {
    const store = setup();
    store.hydrate([
      row({ state: 'in_progress', run: 'round', currentStep: 'scanner.red', updatedAt: 9 }),
      midApproval,
    ]);
    expect(store.getSnapshot().continueAt?.round).toBe('scanner');
  });

  it('a finished round offers nothing to continue after the reload', () => {
    const store = setup();
    store.hydrate([
      row({ state: 'practised', practisedAt: 3 }),
      { ...midApproval, run: null, state: 'practised', currentStep: null },
    ]);
    expect(store.getSnapshot().continueAt).toBeNull();
  });

  it('Continue stops pointing at a run once it finishes in this session', () => {
    const store = setup();
    store.hydrate([midApproval]);
    store.startRun({ round: 'approval', run: 'round', resume: true });
    for (let i = 0; i < 4; i++) store.dispatch({ type: 'skip', now: 1_000 });
    expect(store.getSnapshot().run.status).toBe('finished');
    store.dispatch({ type: 'end' });
    expect(store.getSnapshot().continueAt).toBeNull();
  });
});
