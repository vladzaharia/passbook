import { describe, expect, it } from 'vitest';
import { applyUpdate, emptyProgress, neededRounds } from './training-progress.ts';

const base = emptyProgress('s1', 'scanner', 1);

describe('practice progress', () => {
  it('starts a run, records steps once, and finishes Practised', () => {
    let p = applyUpdate(base, { kind: 'run_start', round: 'scanner', run: 'round' }, 2);
    expect(p).toMatchObject({ state: 'in_progress', run: 'round', stepsDone: [] });
    p = applyUpdate(p, { kind: 'step_done', round: 'scanner', step: 'scanner.green' }, 3);
    p = applyUpdate(p, { kind: 'step_done', round: 'scanner', step: 'scanner.green' }, 4);
    expect(p.stepsDone).toEqual(['scanner.green']);
    expect(p.currentStep).toBe('scanner.green');
    p = applyUpdate(p, { kind: 'round_complete', round: 'scanner' }, 5);
    expect(p).toMatchObject({ state: 'practised', practisedAt: 5, run: null, stepsDone: [] });
  });

  it('stays Practised through a later run and a chapter reset clears the steps', () => {
    const done = applyUpdate(base, { kind: 'round_complete', round: 'scanner' }, 2);
    let p = applyUpdate(done, { kind: 'chapter_start', round: 'scanner', chapter: 'ins_outs' }, 3);
    expect(p).toMatchObject({ state: 'practised', run: 'chapter', chapter: 'ins_outs' });
    p = applyUpdate(p, { kind: 'step_done', round: 'scanner', step: 'scanner.green' }, 4);
    p = applyUpdate(p, { kind: 'chapter_reset', round: 'scanner', chapter: 'ins_outs' }, 5);
    expect(p).toMatchObject({ stepsDone: [], currentStep: null, chapter: 'ins_outs' });
  });

  it('needs the rounds of the role ceiling', () => {
    expect(neededRounds('door')).toEqual(['scanner']);
    expect(neededRounds('manager')).toEqual(['scanner', 'desk', 'approval']);
  });
});
