import { describe, expect, it } from 'vitest';
import type { Check } from '../../../shared/tours/lesson-types.ts';
import { lesson as issue } from '../../../shared/tours/lessons/issue-a-pass/lesson.ts';
import { lesson as blueprint } from '../../../shared/tours/lessons/start-from-blueprint/lesson.ts';
import { evaluate, type Row, type Snapshot } from './evaluate.ts';

const START = 1_000_000;
const lastCheck = (l: typeof issue, chapter: number, title?: string): Check => {
  const steps = l.chapters[chapter]?.steps ?? [];
  const step = title ? steps.find((s) => s.title === title) : steps.at(-1);
  if (!step?.check) throw new Error('no check');
  return step.check;
};

const snap = (route: string, params: Record<string, string>, entity: string, rows: Row[]) =>
  ({
    route: { id: route, params },
    clicked: new Set(),
    fields: {},
    open: [],
    entities: { [entity]: rows },
    refs: { kit: { template: 'kit1' }, context: {}, made: {} },
    next: false,
    startedAt: START,
  }) as unknown as Snapshot;

describe('start-from-blueprint final check', () => {
  const check = lastCheck(blueprint, 1);
  const route = '/admin/o/$orgId/templates/$templateId';
  const mine = { id: 't-mine', createdAt: START + 5 };
  it('ticks on the template page of a template made since the start', () => {
    const v = evaluate(check, snap(route, { templateId: 't-mine' }, 'template', [mine]));
    expect(v.ok).toBe(true);
    expect(v.marks).toEqual([{ name: 'made', kind: 'template', id: 't-mine' }]);
  });
  it('does not tick on an older template, or on a colleague one the page is not showing', () => {
    const old = { id: 't-old', createdAt: START - 99_000_000 };
    expect(evaluate(check, snap(route, { templateId: 't-old' }, 'template', [old])).ok).toBe(false);
    const theirs = { id: 't-theirs', createdAt: START + 9 };
    expect(evaluate(check, snap(route, { templateId: 't-mine' }, 'template', [theirs])).ok).toBe(
      false,
    );
  });
});

describe('issue-a-pass create check', () => {
  const check = lastCheck(issue, 1, 'Create it');
  const route = '/admin/o/$orgId/passes/$passId';
  const base = { holderEmail: 'alex@example.com', templateId: 'kit1' };
  it('ticks on the new pass page for a pass made since the start', () => {
    const rows = [{ id: 'p-new', createdAt: START + 1, ...base }];
    const v = evaluate(check, snap(route, { passId: 'p-new' }, 'pass', rows));
    expect(v.ok).toBe(true);
    expect(v.marks[0]?.id).toBe('p-new');
  });
  it('does not tick on an older pass of the kept kit, or a pass the page is not showing', () => {
    const rows = [
      { id: 'p-old', createdAt: START - 5000, ...base },
      { id: 'p-col', createdAt: START + 2, ...base },
    ];
    expect(evaluate(check, snap(route, { passId: 'p-old' }, 'pass', rows)).ok).toBe(false);
    expect(evaluate(check, snap(route, { passId: 'p-new' }, 'pass', rows)).ok).toBe(false);
  });
});
