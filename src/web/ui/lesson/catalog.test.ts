import { describe, expect, it } from 'vitest';
import type { LessonProgress } from '../../../shared/contracts/tours.ts';
import {
  availableLessons,
  blockedNow,
  continueLesson,
  doneIn,
  lessonsOnPage,
  nextInPath,
} from './catalog.ts';

const org = { kind: 'org', caps: ['org:read'] } as const;

const row = (over: Partial<LessonProgress>): LessonProgress => ({
  tourId: 'rehearsal-sample',
  kind: 'lesson',
  status: 'started',
  step: 1,
  version: 1,
  chapter: 0,
  context: null,
  updatedAt: 10,
  ...over,
});

describe('catalog', () => {
  it('hides a blocked lesson, and lists it in a dev build', () => {
    expect(blockedNow('marker:rehearsal-sample')).toBe(true);
    expect(blockedNow('flag:anything')).toBe(false);
    expect(availableLessons(org).map((l) => l.id)).toEqual([]);
    expect(availableLessons(org, true).map((l) => l.id)).toEqual(['rehearsal-sample']);
  });

  it('keeps lessons to their scope and to held capabilities', () => {
    expect(availableLessons({ kind: 'platform', caps: [] }, true)).toEqual([]);
    expect(availableLessons({ kind: 'org', caps: [] }, true)).toEqual([]);
  });

  it('matches a page only for lessons that name one', () => {
    const all = availableLessons(org, true);
    expect(lessonsOnPage(all, '/admin/o/$orgId/passes')).toEqual([]);
  });

  it('continues the most recent lesson in progress', () => {
    const all = availableLessons(org, true);
    expect(continueLesson(all, {})).toBeNull();
    expect(continueLesson(all, { 'rehearsal-sample': row({ status: 'done' }) })).toBeNull();
    expect(continueLesson(all, { 'rehearsal-sample': row({}) })?.lesson.id).toBe(
      'rehearsal-sample',
    );
  });

  it('counts a lesson done only at its current version', () => {
    const [lesson] = availableLessons(org, true);
    if (!lesson) throw new Error('no lesson');
    expect(doneIn(lesson, row({ status: 'done' }))).toBe(true);
    expect(doneIn(lesson, row({ status: 'done', version: 0 }))).toBe(false);
    expect(doneIn(lesson, undefined)).toBe(false);
  });

  it('finds no next lesson for one that is on no path', () => {
    expect(nextInPath('rehearsal-sample', availableLessons(org, true))).toBeNull();
  });
});
