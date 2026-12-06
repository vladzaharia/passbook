import { describe, expect, it } from 'vitest';
import {
  PracticeDiscardSchema,
  PracticeKitRequestSchema,
  PracticeKitSchema,
  PracticeListSchema,
  PracticeMarkRequestSchema,
} from './rehearsal.ts';
import {
  LessonContextSchema,
  LessonProgressSchema,
  SetLessonProgressSchema,
  TourProgressSchema,
} from './tours.ts';

describe('lesson progress contract', () => {
  const row = { tourId: 'rehearsal-sample', status: 'started', step: 90, version: 1, updatedAt: 1 };

  it('takes a lesson row with a chapter and a context', () => {
    const parsed = LessonProgressSchema.parse({
      ...row,
      kind: 'lesson',
      chapter: 2,
      context: { deviceId: 'd_1' },
    });
    expect(parsed.chapter).toBe(2);
  });

  it('keeps the tour step cap at 50 and lets a lesson reach 120', () => {
    expect(TourProgressSchema.safeParse(row).success).toBe(false);
    expect(
      LessonProgressSchema.safeParse({
        ...row,
        step: 121,
        kind: 'lesson',
        chapter: 0,
        context: null,
      }).success,
    ).toBe(false);
  });

  it('refuses a fourth context key, a long value and a chapter above 20', () => {
    expect(LessonContextSchema.safeParse({ a: '1', b: '2', c: '3', d: '4' }).success).toBe(false);
    expect(LessonContextSchema.safeParse({ a: 'x'.repeat(65) }).success).toBe(false);
    expect(LessonContextSchema.safeParse({ deviceId: 'a b' }).success).toBe(false);
    expect(
      SetLessonProgressSchema.safeParse({ status: 'started', step: 1, version: 1, chapter: 21 })
        .success,
    ).toBe(false);
  });

  it('defaults a set to chapter 0 and refuses a kind from the client', () => {
    expect(SetLessonProgressSchema.parse({ status: 'started', step: 1, version: 1 }).chapter).toBe(
      0,
    );
    expect(
      SetLessonProgressSchema.safeParse({ status: 'started', step: 1, version: 1, kind: 'lesson' })
        .success,
    ).toBe(false);
  });
});

describe('practice contract', () => {
  it('parses the kit exchange', () => {
    expect(
      PracticeKitRequestSchema.parse({
        lessonId: 'issue-a-pass',
        pieces: ['template', 'pass:alex'],
      }).pieces,
    ).toHaveLength(2);
    expect(
      PracticeKitRequestSchema.safeParse({ lessonId: 'issue-a-pass', pieces: [] }).success,
    ).toBe(false);
    expect(
      PracticeKitRequestSchema.safeParse({ lessonId: 'issue-a-pass', pieces: ['Pass:Alex'] })
        .success,
    ).toBe(false);
    expect(
      PracticeKitSchema.parse({ pieces: { template: { kind: 'template', id: 't1' } } }),
    ).toBeTruthy();
  });

  it('parses a list, a mark and a discard result', () => {
    const item = {
      kind: 'pass',
      id: 'p1',
      label: 'Alex Morgan',
      lessonId: 'issue-a-pass',
      piece: null,
    };
    expect(PracticeListSchema.parse({ items: [item] }).items).toHaveLength(1);
    expect(
      PracticeMarkRequestSchema.safeParse({ lessonId: 'issue-a-pass', kind: 'pass', id: 'p1' })
        .success,
    ).toBe(true);
    expect(
      PracticeDiscardSchema.parse({
        discarded: 2,
        failed: [{ kind: 'pass', id: 'p2', code: 'LIVE' }],
      }).discarded,
    ).toBe(2);
    expect(PracticeListSchema.safeParse({ items: [{ ...item, extra: 1 }] }).success).toBe(false);
  });
});
