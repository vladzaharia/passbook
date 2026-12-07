import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AccessRequestDetailSchema,
  AccessRequestListSchema,
} from '@/shared/contracts/access-requests.ts';
import { PublicCatalogSchema } from '@/shared/contracts/catalog.ts';
import { api, listQuery } from '@/web/lib/api.ts';
import { requestKeys } from './keys.ts';
import type { RequestState } from './search.ts';

const BASE = '/api/v1/platform/access-requests';
const path = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

export function useRequestList(state: RequestState, q: string | undefined) {
  return useInfiniteQuery(
    listQuery({
      queryKey: requestKeys.list(state, q ?? ''),
      initialPageParam: undefined as string | undefined,
      queryFn: ({ pageParam, signal }: { pageParam: string | undefined; signal: AbortSignal }) =>
        api.get(BASE, AccessRequestListSchema, {
          query: { state, q, cursor: pageParam, limit: 50 },
          signal,
        }),
      getNextPageParam: (last: { nextCursor: string | null }) => last.nextCursor ?? undefined,
    }),
  );
}

export function useRequest(id: string) {
  return useQuery({
    queryKey: requestKeys.detail(id),
    queryFn: ({ signal }) => api.get(path(id), AccessRequestDetailSchema, { signal }),
  });
}

/** Plan id to catalog name, from the public catalog the wizard reads too. */
export function usePlanNames() {
  return useQuery({
    queryKey: ['catalog', 'public'],
    queryFn: ({ signal }) => api.get('/api/v1/catalog', PublicCatalogSchema, { signal }),
    staleTime: 60_000,
    select: (catalog) => new Map(catalog.plans.map((p) => [p.id as string, p.name])),
  });
}

export function useRequestMutations(id: string) {
  const client = useQueryClient();
  const setDetail = (data: unknown) => {
    client.setQueryData(requestKeys.detail(id), data);
    void client.invalidateQueries({ queryKey: ['access-requests', 'list'] });
    void client.invalidateQueries({ queryKey: requestKeys.count });
  };
  return {
    decline: useMutation({
      mutationFn: (email: boolean) =>
        api.post(`${path(id)}/decline`, AccessRequestDetailSchema, { email }),
      onSuccess: setDetail,
    }),
    reopen: useMutation({
      mutationFn: () => api.post(`${path(id)}/reopen`, AccessRequestDetailSchema),
      onSuccess: setDetail,
    }),
    remove: useMutation({
      mutationFn: () => api.delete(path(id)),
      onSuccess: () => {
        client.removeQueries({ queryKey: requestKeys.detail(id) });
        void client.invalidateQueries({ queryKey: ['access-requests', 'list'] });
        void client.invalidateQueries({ queryKey: requestKeys.count });
      },
    }),
  };
}
