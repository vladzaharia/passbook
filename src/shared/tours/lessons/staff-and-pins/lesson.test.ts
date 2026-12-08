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

  it('needs a capability and only the replay clean-up piece', () => {
    expect(lesson.needs.caps).toEqual(['scanning:manage']);
    expect(lesson.chapters.map((c) => c.needs ?? [])).toEqual([['staff:fresh'], []]);
  });

  it('is Test only', () => {
    expect(lesson.testOnly).toBe(true);
  });

  it('marks the added person, and the mark is the only way a row is claimed', () => {
    const marked = steps.filter((s) => JSON.stringify(s.check).includes('"mark":"staff"'));
    expect(marked).toHaveLength(1);
  });

  describe('the add check', () => {
    const check = find('"mark":"staff"');
    const me = { kit: {}, context: {}, made: {}, me: { userId: 'u1' } };
    const startedAt = 1000;
    const row = (over: Record<string, unknown>) => ({
      id: 's1',
      practice: true,
      createdBy: 'u1',
      createdAt: 2000,
      ...over,
    });
    const run = (rows: Record<string, unknown>[], over: Partial<Snapshot> = {}) =>
      evaluate(
        check,
        snap({ entities: { 'scan-staff': rows }, open: pinOpen, refs: me, startedAt, ...over }),
      );

    it('ticks on the learner practice row made this run, with the PIN panel open', () => {
      expect(run([row({})]).marks).toEqual([{ name: 'staff', kind: 'scan-staff', id: 's1' }]);
      expect(run([row({})], { open: [] }).ok).toBe(false);
      expect(run([]).ok).toBe(false);
    });

    it('ignores a row kept from an earlier run', () => {
      expect(run([row({ createdAt: 500 })]).ok).toBe(false);
    });

    it('ignores another creator and a non-practice row', () => {
      expect(run([row({ createdBy: 'u2' })]).ok).toBe(false);
      expect(run([row({ practice: false })]).ok).toBe(false);
    });

    it('does not match on the name', () => {
      expect(run([row({ name: 'Riley Practice', createdBy: 'u2' })]).ok).toBe(false);
      expect(run([row({ name: 'Anyone' })]).ok).toBe(true);
    });

    it('fails closed when the learner is unknown', () => {
      expect(run([row({})], { refs: { kit: {}, context: {}, made: {} } }).ok).toBe(false);
    });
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
