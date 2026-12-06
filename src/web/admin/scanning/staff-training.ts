import { useInfiniteQuery } from '@tanstack/react-query';
import { z } from 'zod';
import type { PracticeRound } from '@/shared/contracts/scan-practice.ts';
import {
  TrainingListSchema,
  type TrainingStaffRow,
} from '@/shared/contracts/scan-training-progress.ts';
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
  { value: 'any', label: 'any' },
  { value: 'not_practised', label: 'Not practised' },
  { value: 'not_signed_off', label: 'Not signed off' },
] as const;

export const trainingKey = (orgId: string) => ['admin', 'scanning', 'training', orgId] as const;

const PAGE = 200;

/** Every person's training rows, by staff id. A failed read leaves the column empty rather than the tab broken. */
export function useTraining(orgId: string) {
  const mode = useMode();
  const query = useInfiniteQuery({
    queryKey: [...trainingKey(orgId), mode],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api.get('/api/v1/scan-staff/training', TrainingListSchema, {
        query: { orgId, limit: PAGE, ...(pageParam ? { cursor: pageParam } : {}) },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 30_000,
    retry: false,
  });
  if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
  const byId = new Map<string, TrainingStaffRow>();
  for (const page of query.data?.pages ?? [])
    for (const row of page.items) byId.set(row.staffId, row);
  return { byId, ready: query.isSuccess && !query.hasNextPage };
}

/** The same rule the server's filter uses: a needed round not yet practised, or not yet signed off. */
export function matchesTrained(row: TrainingStaffRow | undefined, filter: TrainedFilter): boolean {
  if (filter === 'any') return true;
  if (!row || row.disabledAt !== null) return false;
  return row.rounds.some(
    (r) => r.needed && (filter === 'not_practised' ? r.state !== 'practised' : !r.signedOff),
  );
}

export const TrainedSchema = z.enum(['any', 'not_practised', 'not_signed_off']);
