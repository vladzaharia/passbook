import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PracticeDiscardSchema, PracticeListSchema } from '../../../shared/contracts/rehearsal.ts';
import { api } from '../../lib/api.ts';

const key = (orgId: string | undefined) => ['rehearsal', 'practice', orgId ?? null] as const;
const at = (path: string, orgId: string) =>
  `/api/v1/practice${path}?orgId=${encodeURIComponent(orgId)}`;

/** The practice items the person made in this org. Rehearsal is off for platform pages: no org, no list. */
export function usePracticeItems(orgId: string | undefined) {
  return useQuery({
    queryKey: key(orgId),
    enabled: orgId !== undefined,
    queryFn: ({ signal }) => api.get(at('', orgId ?? ''), PracticeListSchema, { signal }),
    staleTime: 30_000,
  });
}

/** Discards every item at once; the list refetches. */
export function useDiscardAllPractice(orgId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post(at('/discard', orgId ?? ''), PracticeDiscardSchema, {}),
    onSettled: () => qc.invalidateQueries({ queryKey: key(orgId) }),
  });
}
