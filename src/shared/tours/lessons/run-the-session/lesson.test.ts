import { describe, expect, it } from 'vitest';
import { evaluate, type Snapshot } from '../../../../web/ui/lesson/evaluate.ts';
import { lesson } from './lesson.ts';

const SESSION = '/admin/o/$orgId/scanning/sessions/$sessionId';
const snap = (over: Partial<Snapshot>): Snapshot => ({
  route: { id: '/admin/o/$orgId/scanning/', params: {} },
  clicked: new Set(),
  fields: {},
  open: [],
  entities: {},
  refs: {
    kit: { 'session:front-desk': 'sess1', 'pass:alex': 'p1' },
    context: {},
    made: {},
    me: { userId: 'u1' },
  },
  next: false,
  ...over,
});
const steps = lesson.chapters.flatMap((c) => c.steps);
const find = (needle: string) => {
  const check = steps.find((s) => JSON.stringify(s.check).includes(needle))?.check;
  if (!check) throw new Error(`no step with ${needle}`);
  return check;
};

describe('run-the-session', () => {
  it('is three chapters that sum to its minutes, on both paths', () => {
    expect(lesson.chapters).toHaveLength(3);
    expect(lesson.chapters.reduce((n, c) => n + c.minutes, 0)).toBe(lesson.minutes);
    expect(lesson.paths).toEqual(['design-the-scan-screen', 'run-a-door']);
  });

  it('needs a capability, and the kit pieces the chapters use', () => {
    expect(lesson.needs.caps).toEqual(['scanning:manage']);
    expect(lesson.chapters[0]?.needs).toEqual(['session:front-desk']);
    expect(lesson.chapters[2]?.needs).toEqual(['session:front-desk', 'pass:alex', 'device']);
  });

  it('opens the kit session, not any session', () => {
    const check = find(SESSION);
    const here = (id: string) => snap({ route: { id: SESSION, params: { sessionId: id } } });
    expect(evaluate(check, here('other')).ok).toBe(false);
    expect(evaluate(check, here('sess1')).ok).toBe(true);
  });

  it('ticks pause and resume from the session status', () => {
    const paused = find('"status":"paused"');
    const active = find('"status":"active"');
    const row = (status: string, updatedAt = 9000) => ({
      'session-status': [{ id: 'sess1', status, updatedAt }],
    });
    expect(evaluate(paused, snap({ entities: row('active') })).ok).toBe(false);
    expect(evaluate(paused, snap({ entities: row('paused') })).ok).toBe(true);
    expect(evaluate(active, snap({ entities: row('paused') })).ok).toBe(false);
    expect(evaluate(active, snap({ entities: row('active') })).ok).toBe(true);
  });

  it('ignores a status last changed before the lesson started', () => {
    const paused = find('"status":"paused"');
    const row = (updatedAt: number) => ({
      'session-status': [{ id: 'sess1', status: 'paused', updatedAt }],
    });
    expect(evaluate(paused, snap({ startedAt: 5000, entities: row(1000) })).ok).toBe(false);
    expect(evaluate(paused, snap({ startedAt: 5000, entities: row(9000) })).ok).toBe(true);
  });

  it("ticks the check-in only for the learner's own check-in on the kit pass since the start", () => {
    const check = find('"entity":"scan-result"');
    const row = (over: Record<string, unknown> = {}) => ({
      'scan-result': [
        {
          id: 'r1',
          passId: 'p1',
          kind: 'check_in',
          outcome: 'ok',
          undoneAt: null,
          actorUserId: 'u1',
          at: 9000,
          ...over,
        },
      ],
    });
    const at = (entities: Record<string, unknown>) =>
      evaluate(check, snap({ startedAt: 5000, entities: entities as never })).ok;
    expect(at(row({ passId: 'other' }))).toBe(false);
    expect(at(row({ kind: 'undo' }))).toBe(false);
    expect(at(row({ undoneAt: 9100 }))).toBe(false);
    expect(at(row({ at: 1000 }))).toBe(false);
    // Another admin's check-in, or a scanner's, is not the learner's.
    expect(at(row({ actorUserId: 'u2' }))).toBe(false);
    expect(at(row({ actorUserId: null }))).toBe(false);
    expect(at(row())).toBe(true);
  });

  it('never ticks the check-in without a user id', () => {
    const check = find('"entity":"scan-result"');
    const entities = {
      'scan-result': [
        {
          id: 'r1',
          passId: 'p1',
          kind: 'check_in',
          outcome: 'ok',
          undoneAt: null,
          actorUserId: null,
          at: 9000,
        },
      ],
    };
    const refs = { kit: { 'pass:alex': 'p1' }, context: {}, made: {} };
    expect(evaluate(check, snap({ startedAt: 5000, entities: entities as never, refs })).ok).toBe(
      false,
    );
    expect(
      evaluate(
        check,
        snap({ startedAt: 5000, entities: entities as never, refs: { ...refs, me: {} } }),
      ).ok,
    ).toBe(false);
  });

  it('assumes no camera: the lookup is a typed fallback', () => {
    expect(JSON.stringify(lesson)).toMatch(/No camera needed/);
  });
});
