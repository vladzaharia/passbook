import { describe, expect, it } from 'vitest';
import { evaluate, type Snapshot } from '../../../../web/ui/lesson/evaluate.ts';
import { lesson } from './lesson.ts';

describe('create-an-api-key', () => {
  it('is two chapters that sum to its minutes', () => {
    expect(lesson.id).toBe('create-an-api-key');
    expect(lesson.chapters).toHaveLength(2);
    expect(lesson.chapters.reduce((n, c) => n + c.minutes, 0)).toBe(lesson.minutes);
  });

  it('needs a capability, never a role, and no kit piece', () => {
    expect(lesson.needs.caps).toEqual(['integrations:manage']);
    expect(lesson.chapters.every((c) => !c.needs?.length)).toBe(true);
  });

  it('marks the Test key as practice, so Discard revokes it', () => {
    const steps = lesson.chapters.flatMap((c) => c.steps);
    const marked = steps.filter((s) => JSON.stringify(s.check).includes('"mark":"key"'));
    expect(marked).toHaveLength(1);
    expect(JSON.stringify(marked[0]?.check)).toContain('"mode":"test"');
  });

  it('checks the revoke against the key it made', () => {
    const last = lesson.chapters[1]?.steps.at(-1)?.check;
    expect(JSON.stringify(last)).toContain('"made":"key"');
  });

  const snap = (over: Partial<Snapshot>): Snapshot => ({
    route: { id: '/admin/api-keys', params: {} },
    clicked: new Set(),
    fields: {},
    open: [],
    entities: {},
    refs: { kit: {}, context: {}, made: {} },
    next: false,
    ...over,
  });
  const create = () => {
    const check = lesson.chapters
      .flatMap((c) => c.steps)
      .find((s) => JSON.stringify(s.check).includes('"mark":"key"'))?.check;
    if (!check) throw new Error('no create step');
    return check;
  };
  const secretOpen = [{ kind: 'dialog' as const, targets: ['ak-secret'], wizardStep: null }];

  it('passes the create step only once the secret is shown, and marks the listed key', () => {
    const entities = { 'api-key': [{ id: 'mine', name: 'Practice key', mode: 'test' }] };
    expect(evaluate(create(), snap({ entities })).ok).toBe(false);
    const done = evaluate(create(), snap({ entities, open: secretOpen }));
    expect(done.marks).toEqual([{ name: 'key', kind: 'api-key', id: 'mine' }]);
  });

  it('ignores a leftover key before the secret is shown', () => {
    const entities = { 'api-key': [{ id: 'old', name: 'Practice key', mode: 'test' }] };
    expect(evaluate(create(), snap({ entities })).ok).toBe(false);
  });

  it('points the revoke only at the key it made', () => {
    const last = lesson.chapters[1]?.steps.at(-1)?.check;
    if (!last) throw new Error('no revoke step');
    const entities = { 'api-key-revoked': [{ id: 'other' }] };
    const refs = { kit: {}, context: {}, made: { key: 'mine' } };
    expect(evaluate(last, snap({ entities, refs })).ok).toBe(false);
    const mine = { 'api-key-revoked': [{ id: 'other' }, { id: 'mine' }] };
    expect(evaluate(last, snap({ entities: mine, refs })).ok).toBe(true);
  });
});
