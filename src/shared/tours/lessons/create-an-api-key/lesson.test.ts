import { describe, expect, it } from 'vitest';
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
});
