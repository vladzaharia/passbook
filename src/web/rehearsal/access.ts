import type { EntitlementKey } from '../../shared/contracts/entitlements/registry.ts';
import type { LessonProgress } from '../../shared/contracts/tours.ts';
import type { LessonMeta } from '../../shared/tours/lesson-types.ts';
import type { LessonPath } from '../../shared/tours/paths.ts';
import { doneIn } from '../ui/lesson/catalog.ts';

/** Who is looking: scope, capabilities, sandbox, and a plan check (true where the plan is unread). */
export interface Viewer {
  kind: 'org' | 'platform';
  caps: readonly string[];
  /** `membership.testOnly`: a sandbox sees only the paths marked for it. */
  sandbox: boolean;
  entitled: (key: EntitlementKey) => boolean;
}

/** Whether a path's tile shows: this scope, every capability held, plan features on, sandbox allowed. */
export function pathVisible(path: LessonPath, who: Viewer): boolean {
  const a = path.access;
  if (a.scope !== who.kind) return false;
  if (who.sandbox && !a.sandbox) return false;
  if (who.kind === 'org' && !a.caps.every((c) => who.caps.includes(c))) return false;
  return (a.features ?? []).every((k) => who.entitled(k));
}

export const visiblePaths = (paths: readonly LessonPath[], who: Viewer): LessonPath[] =>
  paths.filter((p) => pathVisible(p, who));

export interface PathState {
  path: LessonPath;
  /** The path's own lessons the person can run, in order; tours and `more` entries stand outside. */
  lessons: LessonMeta[];
  done: number;
  total: number;
  minutes: number;
  minutesLeft: number;
  /** The first lesson not done; null when all are. */
  next: LessonMeta | null;
  started: boolean;
}

export function pathState(
  path: LessonPath,
  available: readonly LessonMeta[],
  progress: Readonly<Record<string, LessonProgress>>,
): PathState {
  const lessons = path.entries
    .filter((e) => !e.tour && !e.more)
    .map((e) => available.find((l) => l.id === e.id))
    .filter((l): l is LessonMeta => l !== undefined);
  const isDone = (l: LessonMeta) => doneIn(l, progress[l.id]);
  return {
    path,
    lessons,
    done: lessons.filter(isDone).length,
    total: lessons.length,
    minutes: lessons.reduce((n, l) => n + l.minutes, 0),
    minutesLeft: lessons.filter((l) => !isDone(l)).reduce((n, l) => n + l.minutes, 0),
    next: lessons.find((l) => !isDone(l)) ?? null,
    started: lessons.some((l) => isDone(l) || progress[l.id]?.status === 'started'),
  };
}

export interface LessonFilter {
  query: string;
  notDone: boolean;
  underTen: boolean;
  /** A capability the lesson needs, or '' for any. */
  need: string;
}

export const NO_FILTER: LessonFilter = { query: '', notDone: false, underTen: false, need: '' };

export const isFiltered = (f: LessonFilter): boolean =>
  f.query.trim() !== '' || f.notDone || f.underTen || f.need !== '';

export function filterLessons(
  lessons: readonly LessonMeta[],
  progress: Readonly<Record<string, LessonProgress>>,
  f: LessonFilter,
): LessonMeta[] {
  const q = f.query.trim().toLowerCase();
  return lessons.filter(
    (l) =>
      (q === '' || l.title.toLowerCase().includes(q) || l.area.toLowerCase().includes(q)) &&
      (!f.notDone || !doneIn(l, progress[l.id])) &&
      (!f.underTen || l.minutes < 10) &&
      (f.need === '' || (l.needs.caps as readonly string[]).includes(f.need)),
  );
}

/** Lessons grouped by area, areas in first-seen order. */
export function byArea(lessons: readonly LessonMeta[]): { area: string; lessons: LessonMeta[] }[] {
  const out: { area: string; lessons: LessonMeta[] }[] = [];
  for (const l of lessons) {
    const g = out.find((x) => x.area === l.area);
    if (g) g.lessons.push(l);
    else out.push({ area: l.area, lessons: [l] });
  }
  return out;
}

/** The capabilities lessons ask for, sorted, for the filter. */
export const needsOf = (lessons: readonly LessonMeta[]): string[] =>
  [...new Set(lessons.flatMap((l) => l.needs.caps as readonly string[]))].sort();
