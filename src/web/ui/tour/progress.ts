import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import type { z } from 'zod';
import {
  type LessonProgress,
  LessonProgressSchema,
  MyLessonProgressSchema,
  type SetLessonProgressSchema,
} from '../../../shared/contracts/tours.ts';
import { api } from '../../lib/api.ts';
import { personKey } from '../../lib/person.ts';

type TourProgress = LessonProgress;
/** What the console sends: `chapter` and `context` default to the start of a tour. */
type SetTourProgress = z.input<typeof SetLessonProgressSchema>;

/** A person's progress by tour or lesson id. */
export type ProgressMap = Readonly<Record<string, TourProgress>>;

export const TOURS_KEY = ['me', 'tours'] as const;
const PATH = '/api/v1/me/tours';
const storeKey = () => personKey('wl-tours');

/** The browser's copy for the current person; nothing when storage is blocked or the copy is bad. */
export function readLocal(): ProgressMap {
  try {
    const raw = JSON.parse(localStorage.getItem(storeKey()) ?? '{}') as Record<string, unknown>;
    const out: Record<string, TourProgress> = {};
    for (const [id, row] of Object.entries(raw)) {
      // Rows saved before lessons have no kind, chapter or context.
      const parsed = LessonProgressSchema.safeParse({
        kind: 'tour',
        chapter: 0,
        context: null,
        ...(row as object),
      });
      if (parsed.success && parsed.data.tourId === id) out[id] = parsed.data;
    }
    return out;
  } catch {
    // Storage blocked or the JSON is not ours: the server's rows still arrive.
    return {};
  }
}

export function writeLocal(map: ProgressMap): void {
  try {
    localStorage.setItem(storeKey(), JSON.stringify(map));
  } catch {
    // Storage full or blocked: the server keeps the progress, the welcome may show once more.
  }
}

const RANK = { offered: 0, started: 1, dismissed: 2, done: 3 } as const;

/** Whether `a` is further along than `b`: a later version, then status, then step, then time. */
function ahead(a: TourProgress, b: TourProgress): boolean {
  if (a.version !== b.version) return a.version > b.version;
  if (a.status !== b.status) return RANK[a.status] > RANK[b.status];
  if (a.step !== b.step) return a.step > b.step;
  return a.updatedAt >= b.updatedAt;
}

/** Server rows and the browser's copy, the row further along winning per tour (the two clocks differ). */
export function mergeProgress(server: readonly TourProgress[], local: ProgressMap): ProgressMap {
  const out: Record<string, TourProgress> = { ...local };
  for (const row of server) {
    if (row.kind === 'lesson') continue;
    const mine = out[row.tourId];
    if (!mine || ahead(row, mine)) out[row.tourId] = row;
  }
  return out;
}

async function fetchProgress(signal: AbortSignal): Promise<ProgressMap> {
  const { items } = await api.get(PATH, MyLessonProgressSchema, { signal });
  const merged = mergeProgress(items, readLocal());
  writeLocal(merged);
  return merged;
}

/**
 * The person's progress. `progress` is the browser's copy until the server answers; `settled` turns
 * true once it has, so a welcome waits for it; a failed read never settles, so it cannot offer the
 * welcome over a finished tour.
 */
export function useTourProgress(enabled = true): { progress: ProgressMap; settled: boolean } {
  const q = useQuery({
    queryKey: TOURS_KEY,
    queryFn: ({ signal }) => fetchProgress(signal),
    enabled,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
  // The browser's copy is parsed once per answer, not on every render.
  const progress = useMemo(() => q.data ?? readLocal(), [q.data]);
  return { progress, settled: q.isSuccess };
}

/** Whether "Not now" on the welcome may record a dismissal: only over no row or a bare offer. */
export function mayDismissWelcome(row: TourProgress | undefined): boolean {
  return !row || row.status === 'offered';
}

/** A replay of a finished tour must not downgrade it: only its next finish is written. */
export function mayWriteProgress(
  row: TourProgress | undefined,
  next: { status: TourProgress['status']; version: number },
): boolean {
  return !(row?.status === 'done' && row.version === next.version && next.status !== 'done');
}

/** Records a step, an end or a finish at once; the server write follows. */
export function useSetTourProgress(): (tourId: string, next: SetTourProgress) => void {
  const qc = useQueryClient();
  const { mutate } = useMutation({
    // One write at a time, in the order made, so a late step cannot land after the end.
    scope: { id: 'tours' },
    mutationFn: ({ tourId, next }: { tourId: string; next: SetTourProgress }) =>
      api.put(`${PATH}/${encodeURIComponent(tourId)}`, LessonProgressSchema, next),
    onSuccess: (row) => {
      const map = mergeProgress([row], qc.getQueryData<ProgressMap>(TOURS_KEY) ?? readLocal());
      qc.setQueryData(TOURS_KEY, map);
      writeLocal(map);
    },
    // biome-ignore lint/suspicious/noConsole: the web has no client log; this is the one stable code
    onError: (err) => console.warn('tours.save_failed', err),
  });
  return useCallback(
    (tourId, next) => {
      const row: TourProgress = {
        kind: 'tour',
        chapter: 0,
        context: null,
        ...next,
        tourId,
        updatedAt: Date.now(),
      };
      const map = { ...(qc.getQueryData<ProgressMap>(TOURS_KEY) ?? readLocal()), [tourId]: row };
      qc.setQueryData(TOURS_KEY, map);
      writeLocal(map);
      mutate({ tourId, next });
    },
    [qc, mutate],
  );
}
