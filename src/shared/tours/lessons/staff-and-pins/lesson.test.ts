import { describe, expect, it } from 'vitest';
import { evaluate, type Snapshot } from '../../../../web/ui/lesson/evaluate.ts';
import { lesson } from './lesson.ts';

const snap = (over: Partial<Snapshot>): Snapshot => ({
  route: { id: '/admin/o/$orgId/scanning/', params: {} },
  clicked: new Set(),
  fields: {},
  open: [],
  entities: {},
  refs: { kit: {}, context: {}, made: {} },
  next: false,
  ...over,
});
const steps = lesson.chapters.flatMap((c) => c.steps);
const find = (needle: string) => {
  const check = steps.find((s) => JSON.stringify(s.check).includes(needle))?.check;
  if (!check) throw new Error(`no step with ${needle}`);
  return check;
};
const pinOpen = [{ kind: 'dialog' as const, targets: ['st-pin'], wizardStep: null }];

describe('staff-and-pins', () => {
  it('is two chapters that sum to its minutes, on the run-a-door path', () => {
    expect(lesson.chapters).toHaveLength(2);
    expect(lesson.chapters.reduce((n, c) => n + c.minutes, 0)).toBe(lesson.minutes);
    expect(lesson.paths).toEqual(['run-a-door']);
  });

  it('needs a capability and no kit piece', () => {
    expect(lesson.needs.caps).toEqual(['scanning:manage']);
    expect(lesson.chapters.every((c) => !c.needs?.length)).toBe(true);
  });

  it('marks the added person as practice, so Discard disables them', () => {
    const marked = steps.filter((s) => JSON.stringify(s.check).includes('"mark":"staff"'));
    expect(marked).toHaveLength(1);
  });

  it('ticks the add only once the PIN panel is open and the person is on the list', () => {
    const check = find('"mark":"staff"');
    const entities = { 'scan-staff': [{ id: 's1', name: 'Riley Practice' }] };
    expect(evaluate(check, snap({ entities })).ok).toBe(false);
    expect(evaluate(check, snap({ open: pinOpen })).ok).toBe(false);
    const done = evaluate(check, snap({ entities, open: pinOpen }));
    expect(done.marks).toEqual([{ name: 'staff', kind: 'scan-staff', id: 's1' }]);
  });

  it('ticks the role change only for the person it made', () => {
    const check = find('"role":"manager"');
    const refs = { kit: {}, context: {}, made: { staff: 's1' } };
    const other = { 'scan-staff': [{ id: 'sam', role: 'manager' }] };
    expect(evaluate(check, snap({ entities: other, refs })).ok).toBe(false);
    const mine = { 'scan-staff': [{ id: 's1', role: 'manager' }] };
    expect(evaluate(check, snap({ entities: mine, refs })).ok).toBe(true);
  });

  it('ticks the reset only when the PIN is shown again and was renewed', () => {
    const check = find('"pinRenewed":true');
    const refs = { kit: {}, context: {}, made: { staff: 's1' } };
    const same = { 'scan-staff': [{ id: 's1', pinRenewed: false }] };
    const renewed = { 'scan-staff': [{ id: 's1', pinRenewed: true }] };
    expect(evaluate(check, snap({ entities: renewed, refs })).ok).toBe(false);
    expect(evaluate(check, snap({ entities: same, refs, open: pinOpen })).ok).toBe(false);
    expect(evaluate(check, snap({ entities: renewed, refs, open: pinOpen })).ok).toBe(true);
  });

  it('never names a PIN', () => {
    expect(JSON.stringify(lesson)).not.toMatch(/pin":"|pinCode|\d{6}/i);
  });
});
