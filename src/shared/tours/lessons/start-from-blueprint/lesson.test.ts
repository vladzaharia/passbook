import { describe, expect, it } from 'vitest';
import { lesson } from './lesson.ts';

describe('start-from-blueprint', () => {
  it('is two chapters that sum to its minutes', () => {
    expect(lesson.id).toBe('start-from-blueprint');
    expect(lesson.chapters).toHaveLength(2);
    expect(lesson.chapters.reduce((n, c) => n + c.minutes, 0)).toBe(lesson.minutes);
  });

  it('marks the template the learner makes as practice, on its last step', () => {
    const last = lesson.chapters[1]?.steps.at(-1)?.check;
    expect(JSON.stringify(last)).toContain('"mark":"made"');
    expect(JSON.stringify(last)).toContain('Corner Coffee card');
  });

  it('needs no kit piece: the learner makes the template', () => {
    expect(lesson.chapters.every((c) => !c.needs?.length)).toBe(true);
  });
});
