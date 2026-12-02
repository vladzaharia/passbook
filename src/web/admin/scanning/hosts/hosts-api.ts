import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import type { z } from 'zod';
import {
  type ScanHost,
  type ScanHostCreateSchema,
  ScanHostListSchema,
  type ScanHostPatchSchema,
  ScanHostSchema,
} from '@/shared/contracts/scan-hosts.ts';
import { api } from '@/web/lib/api.ts';
import { useMode } from '@/web/lib/mode.ts';

export const HOSTS_PAGE = 50;
const keyOf = (orgId: string) => ['admin', 'scanning', 'hosts', orgId] as const;

/** The org's hosts in the current mode, newest first, searched by name. */
export function useHosts(orgId: string, q: string) {
  const mode = useMode();
  return useInfiniteQuery({
    queryKey: [...keyOf(orgId), mode, q],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api.get('/api/v1/scan-hosts', ScanHostListSchema, {
        query: {
          orgId,
          ...(q ? { q } : {}),
          limit: HOSTS_PAGE,
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
}

export function useAddHost(orgId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: z.input<typeof ScanHostCreateSchema>) =>
      api.post('/api/v1/scan-hosts', ScanHostSchema, body, { query: { orgId } }),
    onSuccess: () => client.invalidateQueries({ queryKey: keyOf(orgId) }),
  });
}

export function useEditHost(orgId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ host, body }: { host: ScanHost; body: z.input<typeof ScanHostPatchSchema> }) =>
      api.patch(`/api/v1/scan-hosts/${encodeURIComponent(host.id)}`, ScanHostSchema, body),
    onSuccess: () => client.invalidateQueries({ queryKey: keyOf(orgId) }),
  });
}
