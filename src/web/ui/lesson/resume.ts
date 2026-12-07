import { useEffect, useRef } from 'react';
import { getMode } from '../../lib/mode.ts';
import type { Where } from './catalog.ts';
import { availableLessons } from './catalog.ts';
import type { LessonProgressMap } from './progress.ts';

type ResumeArgs = {
  idle: boolean;
  orgId: string | null | undefined;
  onPlatform: boolean;
  where: Where;
  lessons: LessonProgressMap;
  startLesson: (lessonId: string, opts?: { resume?: boolean }) => void;
};

/** A lesson begun before the page loaded comes back, when the person is still in Test. */
export function useLessonResume({
  idle,
  orgId,
  onPlatform,
  where,
  lessons,
  startLesson,
}: ResumeArgs) {
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !idle) return;
    if (!orgId && !onPlatform) return;
    resumed.current = true;
    if (orgId && getMode() !== 'test') return;
    const found = availableLessons(where, import.meta.env.DEV)
      .map((m) => ({ m, r: lessons[m.id] }))
      .filter((x) => x.r?.kind === 'lesson' && x.r.status === 'started')
      .sort((a, b) => (b.r?.updatedAt ?? 0) - (a.r?.updatedAt ?? 0))[0];
    if (found) startLesson(found.m.id, { resume: true });
  }, [idle, orgId, onPlatform, where, lessons, startLesson]);
}
