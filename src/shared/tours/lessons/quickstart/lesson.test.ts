import { describe, expect, it } from 'vitest';
import { lesson } from './lesson.ts';

describe('quickstart', () => {
  it('is one chapter of its minutes, held back until the Workbench has a lesson host', () => {
    expect(lesson.id).toBe('quickstart');
    expect(lesson.chapters).toHaveLength(1);
    expect(lesson.chapters[0]?.minutes).toBe(lesson.minutes);
    expect(lesson.blockedUntil).toBe('marker:workbench-lesson-host');
  });

  it('ends when the Workbench records the sandbox as done', () => {
    const last = lesson.chapters[0]?.steps.at(-1)?.check;
    expect(JSON.stringify(last)).toContain('"entity":"quickstart"');
  });
});
