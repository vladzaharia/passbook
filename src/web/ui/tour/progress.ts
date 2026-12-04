import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import {
  MyToursSchema,
  type SetTourProgress,
  type TourProgress,
  TourProgressSchema,
} from '../../../shared/contracts/tours.ts';
import { api } from '../../lib/api.ts';
import { ApiError } from '../../lib/errors.ts';
import { personKey } from '../../lib/person.ts';

/** A person's progress by tour id. */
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
      const parsed = TourProgressSchema.safeParse(row);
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

/** Server rows and the browser's copy, the newer row winning per tour. */
export function mergeProgress(server: readonly TourProgress[], local: ProgressMap): ProgressMap {
  const out: Record<string, TourProgress> = { ...local };
  for (const row of server) {
    const mine = out[row.tourId];
    if (!mine || row.updatedAt >= mine.updatedAt) out[row.tourId] = row;
  }
  return out;
}

async function fetchProgress(signal: AbortSignal): Promise<ProgressMap> {
  let rows: TourProgress[] = [];
  try {
    rows = (await api.get(PATH, MyToursSchema, { signal })).items;
  } catch (err) {
    // Before the route ships the browser's copy is the record.
    if (!(err instanceof ApiError && err.status === 404)) throw err;
  }
  const merged = mergeProgress(rows, readLocal());
  writeLocal(merged);
  return merged;
}

/**
 * The person's progress. `progress` is the browser's copy until the server answers; `settled` turns
 * true once it has (or failed), so a welcome waits for it unless the copy already decides.
 */
export function useTourProgress(enabled = true): { progress: ProgressMap; settled: boolean } {
  const q = useQuery({
    queryKey: TOURS_KEY,
    queryFn: ({ signal }) => fetchProgress(signal),
    enabled,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
  return { progress: q.data ?? readLocal(), settled: q.isFetched || q.isError };
}

/** Records a step, an end or a finish at once; the server write follows. */
export function useSetTourProgress(): (tourId: string, next: SetTourProgress) => void {
  const qc = useQueryClient();
  const { mutate } = useMutation({
    mutationFn: ({ tourId, next }: { tourId: string; next: SetTourProgress }) =>
      api.put(`${PATH}/${encodeURIComponent(tourId)}`, TourProgressSchema, next),
  });
  return useCallback(
    (tourId, next) => {
      const row: TourProgress = { tourId, ...next, updatedAt: Date.now() };
      const map = { ...(qc.getQueryData<ProgressMap>(TOURS_KEY) ?? readLocal()), [tourId]: row };
      qc.setQueryData(TOURS_KEY, map);
      writeLocal(map);
      mutate({ tourId, next });
    },
    [qc, mutate],
  );
}
