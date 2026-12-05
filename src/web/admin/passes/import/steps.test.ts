import { describe, expect, it } from 'vitest';
import { IMPORT_COPY as C } from '@/shared/copy/imports.ts';
import { importModel, STEP } from './steps.ts';

describe('import rail', () => {
  const summary = {
    source: 'people.csv',
    match: C.rail.matched(8, 9),
    check: C.rail.checked(150, 10),
  };

  it('words the match and check summaries', () => {
    expect(C.rail.matched(8, 9)).toBe('8 of 9 matched');
    expect(C.rail.checked(150, 10)).toBe('150 ok · 10 skipped');
  });

  it('shows a summary only under steps before the current one', () => {
    const m = importModel(STEP.check, summary, () => undefined);
    expect(m.steps.map((s) => s.summary)).toEqual([
      'people.csv',
      '8 of 9 matched',
      undefined,
      undefined,
    ]);
    expect(m.steps.map((s) => s.state)).toEqual(['done', 'done', 'current', 'todo']);
    expect(m.last).toBe(false);
  });

  it('marks the issue step last and routes go to the step index', () => {
    const seen: number[] = [];
    const m = importModel(STEP.issue, summary, (n) => seen.push(n));
    expect(m.last).toBe(true);
    expect(m.steps[2]?.summary).toBe('150 ok · 10 skipped');
    m.go('match');
    expect(seen).toEqual([STEP.match]);
  });

  it('words the Done content', () => {
    expect(C.done.title(172)).toBe('172 passes issued');
    expect(C.done.title(1)).toBe('1 pass issued');
    expect(C.done.line(3, 0)).toBe('3 skipped');
    expect(C.done.line(3, 2)).toBe('3 skipped · 2 failed');
    expect(C.done.emailsTitle).toBe('Emails go out');
    expect(C.done.undoTitle).toBe('Undo for 24 hours');
  });
});
