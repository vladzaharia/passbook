import { type MutableRefObject, useCallback } from 'react';
import { type LessonProgressMap, useSetLessonProgress } from './progress.ts';
import { useStopTestOnlyLesson } from './test-only-stop.ts';

/** Ends a running Test-only lesson for the mode; its row is left `dismissed` so a stale `started` never restricts later. */
export function useEndTestOnlyLesson(
  lessonId: string | null,
  rows: MutableRefObject<LessonProgressMap>,
  clear: () => void,
): void {
  const save = useSetLessonProgress();
  useStopTestOnlyLesson(
    lessonId,
    useCallback(() => {
      const row = lessonId ? rows.current[lessonId] : undefined;
      if (lessonId && row) {
        save(lessonId, {
          status: 'dismissed',
          step: row.step,
          chapter: row.chapter,
          version: row.version,
          context: row.context,
        });
      }
      clear();
    }, [lessonId, rows, save, clear]),
  );
}
