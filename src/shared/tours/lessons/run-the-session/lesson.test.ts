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
  refs: { kit: { 'session:front-desk': 'sess1', 'pass:alex': 'p1' }, context: {}, made: {} },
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
    const row = (status: string) => ({ 'session-status': [{ id: 'sess1', status }] });
    expect(evaluate(paused, snap({ entities: row('active') })).ok).toBe(false);
    expect(evaluate(paused, snap({ entities: row('paused') })).ok).toBe(true);
    expect(evaluate(active, snap({ entities: row('paused') })).ok).toBe(false);
    expect(evaluate(active, snap({ entities: row('active') })).ok).toBe(true);
  });

  it('ticks the check-in only for the kit pass', () => {
    const check = find('"entity":"scan-check-in"');
    const rows = (passId: string) => ({ 'scan-check-in': [{ id: 'r1', passId }] });
    expect(evaluate(check, snap({ entities: rows('other') })).ok).toBe(false);
    expect(evaluate(check, snap({ entities: rows('p1') })).ok).toBe(true);
  });

  it('assumes no camera: the lookup is a typed fallback', () => {
    expect(JSON.stringify(lesson)).toMatch(/No camera needed/);
  });
});
