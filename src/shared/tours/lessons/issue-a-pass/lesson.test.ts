import { describe, expect, it } from 'vitest';
import { lesson } from './lesson.ts';

describe('issue-a-pass', () => {
  it('is two chapters that sum to its minutes', () => {
    expect(lesson.id).toBe('issue-a-pass');
    expect(lesson.chapters).toHaveLength(2);
    expect(lesson.chapters.reduce((n, c) => n + c.minutes, 0)).toBe(lesson.minutes);
  });

  it('starts from the kit template', () => {
    expect(lesson.chapters[0]?.needs).toEqual(['template']);
  });

  it('marks the issued pass as practice, tied to the kit template', () => {
    const create = lesson.chapters[1]?.steps.find((s) => s.title === 'Create it')?.check;
    const parts = JSON.stringify(create);
    expect(parts).toContain('"mark":"issued"');
    expect(parts).toContain('"param":"passId"');
    expect(parts).toContain('"since":"createdAt"');
    expect(parts).toContain('"kit":"template"');
  });
});
