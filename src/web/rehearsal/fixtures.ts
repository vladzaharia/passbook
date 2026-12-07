import type { LessonProgress } from '../../shared/contracts/tours.ts';
import type { LessonMeta } from '../../shared/tours/lesson-types.ts';
import { PATHS } from '../../shared/tours/paths.ts';
import type { Viewer } from './access.ts';

/** A lesson for a test: ids follow the real paths so tiles find their lessons. */
export const lessonMeta = (id: string, over: Partial<LessonMeta> = {}): LessonMeta => ({
  id,
  kind: 'lesson',
  version: 1,
  title: id.replaceAll('-', ' '),
  area: 'Passes',
  minutes: 5,
  scope: 'org',
  paths: [],
  routes: [],
  needs: { caps: [] },
  chapters: [],
  ...over,
});

/** Every lesson of every path, so a test sees the tiles the viewer's access allows. */
export const allPathLessons = (): LessonMeta[] =>
  [...new Set(PATHS.flatMap((p) => p.entries.filter((e) => !e.tour).map((e) => e.id)))].map((id) =>
    lessonMeta(id),
  );

export const lessonRow = (over: Partial<LessonProgress>): LessonProgress => ({
  tourId: 'start-from-blueprint',
  kind: 'lesson',
  status: 'started',
  step: 1,
  version: 1,
  chapter: 0,
  context: null,
  updatedAt: 10,
  ...over,
});

export const viewerOf = (over: Partial<Viewer> = {}): Viewer => ({
  kind: 'org',
  caps: [],
  sandbox: false,
  entitled: () => true,
  ...over,
});
