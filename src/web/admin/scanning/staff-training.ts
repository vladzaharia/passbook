import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { PracticeRound } from '@/shared/contracts/scan-practice.ts';
import {
  TrainingListSchema,
  type TrainingStaffRow,
} from '@/shared/contracts/scan-training-progress.ts';
import { STAFF_TRAINING_COPY as C } from '@/shared/copy/scan-practice-staff.ts';
import { api } from '@/web/lib/api.ts';
import { useMode } from '@/web/lib/mode.ts';

export const ROUND_LABEL: Record<PracticeRound, string> = {
  scanner: 'Scanner',
  desk: 'Desk',
  approval: 'Approval',
  kiosk: 'Kiosk',
};

export type TrainedFilter = 'any' | 'not_practised' | 'not_signed_off';

export const TRAINED_OPTIONS = [
  { value: 'any', label: C.any },
  { value: 'not_practised', label: C.notPractised },
  { value: 'not_signed_off', label: C.notSignedOff },
] as const;

export const trainingKey = (orgId: string) => ['admin', 'scanning', 'training', orgId] as const;

const PAGE = 200;

/** Training rows by staff id, read in full. `filter` and `q` go to the server, so the rule never drifts. A failed read leaves the column empty rather than the tab broken. */
export function useTraining(
  orgId: string,
  opts: { enabled: boolean; filter?: Exclude<TrainedFilter, 'any'>; q?: string },
) {
  const mode = useMode();
  const { filter, q } = opts;
  const query = useInfiniteQuery({
    queryKey: [...trainingKey(orgId), mode, filter ?? null, q ?? ''],
    enabled: opts.enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api.get('/api/v1/scan-staff/training', TrainingListSchema, {
        query: {
          orgId,
          limit: PAGE,
          ...(filter ? { filter } : {}),
          ...(q ? { q } : {}),
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 30_000,
    retry: false,
  });
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const byId = new Map<string, TrainingStaffRow>();
  for (const page of query.data?.pages ?? [])
    for (const row of page.items) byId.set(row.staffId, row);
  return { byId, ready: query.isSuccess ? !query.hasNextPage : query.isError };
}
