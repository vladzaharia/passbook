import { PATH_INDEX } from '../../../generated/lesson-paths.ts';
import { LESSON_META } from '../../../generated/tour-index.ts';
import { BLOCKED_MARKERS } from '../../../shared/blocked-markers.ts';
import type { LessonProgress } from '../../../shared/contracts/tours.ts';
import type { BlockedUntil, LessonMeta } from '../../../shared/tours/lesson-types.ts';
import { onLessonRoute } from './route-guard.ts';

/** The web's switch for Rehearsal (the Worker has its own, `REHEARSAL_ENABLED`). Default on; "0" is the kill switch. */
export const REHEARSAL_ON = import.meta.env.VITE_REHEARSAL_ENABLED !== '0';

const ALL: readonly LessonMeta[] = LESSON_META;

/** Whether a flag or marker still holds something back. Flags are on platform-wide. */
export const blockedNow = (until: BlockedUntil | undefined): boolean =>
  until?.startsWith('marker:') ? BLOCKED_MARKERS.has(until.slice('marker:'.length)) : false;

export interface Where {
  kind: 'org' | 'platform';
  /** The person's capabilities in this org. */
  caps: readonly string[];
}

/** The lessons a person can start here: this scope, held capabilities, not blocked (a dev build lists blocked ones too). */
export function availableLessons(where: Where, dev = false): LessonMeta[] {
  if (!REHEARSAL_ON) return [];
  return ALL.filter(
    (l) =>
      l.scope === where.kind &&
      (dev || !blockedNow(l.blockedUntil)) &&
      (where.kind === 'platform' || l.needs.caps.every((c) => where.caps.includes(c))),
  );
}

/** The lessons that teach the page the person is on. */
export const lessonsOnPage = (lessons: readonly LessonMeta[], routeId: string): LessonMeta[] =>
  lessons.filter(
    (l) => l.routes.length > 0 && onLessonRoute(l.routes, { id: routeId, params: {} }),
  );

/** The lesson begun most recently and not finished. */
export function continueLesson(
  lessons: readonly LessonMeta[],
  progress: Readonly<Record<string, LessonProgress>>,
): { lesson: LessonMeta; row: LessonProgress } | null {
  let best: { lesson: LessonMeta; row: LessonProgress } | null = null;
  for (const lesson of lessons) {
    const row = progress[lesson.id];
    if (row?.kind !== 'lesson' || row.status !== 'started') continue;
    if (!best || row.updatedAt > best.row.updatedAt) best = { lesson, row };
  }
  return best;
}

/** The next lesson on the first path that holds this one, if the person can start it. */
export function nextInPath(id: string, lessons: readonly LessonMeta[]): LessonMeta | null {
  for (const path of PATH_INDEX) {
    const at = path.entries.findIndex((e) => e.id === id);
    if (at < 0) continue;
    for (const e of path.entries.slice(at + 1)) {
      const found = lessons.find((l) => l.id === e.id);
      if (found) return found;
    }
    return null;
  }
  return null;
}

export const doneIn = (lesson: LessonMeta, row: LessonProgress | undefined): boolean =>
  row?.status === 'done' && row.version >= lesson.version;
