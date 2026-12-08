import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { z } from 'zod';
import {
  LessonContextSchema,
  type LessonProgress,
  LessonProgressSchema,
  type SetLessonProgress,
  TourKindSchema,
} from '../../../shared/contracts/tours.ts';
import { api } from '../../lib/api.ts';
import { personKey } from '../../lib/person.ts';
import { parseAdminPath } from '../../lib/scope.ts';
import { mayWriteProgress } from '../tour/progress.ts';
import { noteRefusedOutsideTest } from './test-only-stop.ts';

/** A person's lesson progress by lesson id. */
export type LessonProgressMap = Readonly<Record<string, LessonProgress>>;

/** Under `['me','tours']` so a mode change keeps it (see the reset predicate in `lib/query-client.ts`). */
export const LESSONS_KEY = ['me', 'tours', 'lessons'] as const;
/** The key the observer skips: a lesson's own write is not a change a check reads. */
export const LESSON_MUTATION_KEY = ['lesson', 'progress'] as const;
const PATH = '/api/v1/me/tours';
const storeKey = () => personKey('wl-lessons');

/**
 * A stored row as the server sends it. A server that has not learned lessons yet sends tour rows
 * without `kind`, `chapter` and `context`; they read as tours at chapter 0 and are not lessons.
 */
const RowSchema = LessonProgressSchema.extend({
  kind: TourKindSchema.default('tour'),
  chapter: LessonProgressSchema.shape.chapter.default(0),
  context: LessonContextSchema.nullable().default(null),
});
const AnswerSchema = z.strictObject({ items: z.array(RowSchema) });

/** A write inside an org names it, so the server can check context ids and note where a Test-only lesson runs. */
export function lessonPath(lessonId: string): string {
  const scope = parseAdminPath(window.location.pathname).scope;
  const orgId = scope?.kind === 'org' ? scope.orgId : undefined;
  const base = `${PATH}/${encodeURIComponent(lessonId)}`;
  return orgId ? `${base}?orgId=${encodeURIComponent(orgId)}` : base;
}

/** The browser's copy for the current person; nothing when storage is blocked or the copy is bad. */
export function readLocal(): LessonProgressMap {
  try {
    const raw = JSON.parse(localStorage.getItem(storeKey()) ?? '{}') as Record<string, unknown>;
    const out: Record<string, LessonProgress> = {};
    for (const [id, row] of Object.entries(raw)) {
      const parsed = RowSchema.safeParse(row);
      if (parsed.success && parsed.data.tourId === id && parsed.data.kind === 'lesson') {
        out[id] = parsed.data;
      }
    }
    return out;
  } catch {
    // Storage blocked or the JSON is not ours: the server's rows still arrive.
    return {};
  }
}

export function writeLocal(map: LessonProgressMap): void {
  try {
    localStorage.setItem(storeKey(), JSON.stringify(map));
  } catch {
    // Storage full or blocked: the server keeps the progress, the lesson resumes from there.
  }
}

const RANK = { offered: 0, started: 1, dismissed: 2, done: 3 } as const;

/** Whether `a` is further along than `b`: a later version, then status, chapter, step, then time. */
function ahead(a: LessonProgress, b: LessonProgress): boolean {
  if (a.version !== b.version) return a.version > b.version;
  if (a.status !== b.status) return RANK[a.status] > RANK[b.status];
  if (a.chapter !== b.chapter) return a.chapter > b.chapter;
  if (a.step !== b.step) return a.step > b.step;
  return a.updatedAt >= b.updatedAt;
}

/** Server rows and the browser's copy, the row further along winning per lesson. Tour rows are left out. */
export function mergeLessonProgress(
  server: readonly LessonProgress[],
  local: LessonProgressMap,
): LessonProgressMap {
  const out: Record<string, LessonProgress> = { ...local };
  for (const row of server) {
    if (row.kind !== 'lesson') continue;
    const mine = out[row.tourId];
    if (!mine || ahead(row, mine)) out[row.tourId] = row;
  }
  return out;
}

async function fetchProgress(signal: AbortSignal): Promise<LessonProgressMap> {
  const { items } = await api.get(PATH, AnswerSchema, { signal });
  const merged = mergeLessonProgress(items, readLocal());
  writeLocal(merged);
  return merged;
}

/**
 * The person's lesson progress. `progress` is the browser's copy until the server answers;
 * `settled` turns true once it has, so a resume waits for it.
 */
export function useLessonProgress(enabled = true): {
  progress: LessonProgressMap;
  settled: boolean;
} {
  const q = useQuery({
    queryKey: LESSONS_KEY,
    queryFn: ({ signal }) => fetchProgress(signal),
    enabled,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const progress = useMemo(() => q.data ?? readLocal(), [q.data]);
  return { progress, settled: q.isSuccess };
}

/** Records a step, a chapter, an end or a finish at once; the server write follows. */
export function useSetLessonProgress(): (lessonId: string, next: SetLessonProgress) => void {
  const qc = useQueryClient();
  const { mutate } = useMutation({
    mutationKey: LESSON_MUTATION_KEY,
    // One write at a time, in the order made, so a late step cannot land after the end.
    scope: { id: 'lessons' },
    mutationFn: ({ lessonId, next }: { lessonId: string; next: SetLessonProgress }) =>
      api.put(lessonPath(lessonId), RowSchema, next),
    onSuccess: (row) => {
      const map = mergeLessonProgress(
        [row],
        qc.getQueryData<LessonProgressMap>(LESSONS_KEY) ?? readLocal(),
      );
      qc.setQueryData(LESSONS_KEY, map);
      writeLocal(map);
    },
    onError: (err) => {
      if (noteRefusedOutsideTest(err)) return;
      // biome-ignore lint/suspicious/noConsole: the web has no client log; this is the one stable code
      console.warn('lessons.save_failed', err);
    },
  });
  return useCallback(
    (lessonId, next) => {
      const map = qc.getQueryData<LessonProgressMap>(LESSONS_KEY) ?? readLocal();
      // A replay of a finished lesson must not downgrade it: only its next finish is written. A fresh start (`restart`) is
      // the person's own choice to run it again, and the server's start stamp, which practice marks need, rides on it.
      if (next.restart !== true && !mayWriteProgress(map[lessonId], next)) return;
      const row: LessonProgress = {
        tourId: lessonId,
        kind: 'lesson',
        status: next.status,
        step: next.step,
        version: next.version,
        chapter: next.chapter,
        context: next.context ?? null,
        updatedAt: Date.now(),
      };
      const local = { ...map, [lessonId]: row };
      qc.setQueryData(LESSONS_KEY, local);
      writeLocal(local);
      mutate({ lessonId, next });
    },
    [qc, mutate],
  );
}
