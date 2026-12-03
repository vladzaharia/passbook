import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import {
  type ConflictDto,
  ConflictListSchema,
  ConflictSchema,
} from '@/shared/contracts/connections-conflicts.ts';
import {
  type CreateLinkSchema,
  LinkListSchema,
  LinkSchema,
} from '@/shared/contracts/connections-links.ts';
import { OpListSchema, OpSchema, OutboundSchema } from '@/shared/contracts/connections-ops.ts';
import { api } from '../../lib/api.ts';
import { connectionKeys } from './api.ts';

const key = (id: string, part: string, filter: string | undefined) =>
  [...connectionKeys.detail(id), part, filter ?? 'all'] as const;

/** Pages of one connection's sub-resource, 50 at a time. */
function usePages<T extends { items: unknown[]; nextCursor: string | null }>(
  id: string,
  part: 'links' | 'ops' | 'conflicts',
  schema: z.ZodType<T>,
  status: string | undefined,
  extra: Record<string, string> = {},
) {
  return useInfiniteQuery({
    queryKey: key(id, part, status ?? JSON.stringify(extra)),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api.get(`/api/v1/connections/${id}/${part}`, schema, {
        query: { cursor: pageParam, limit: 50, status, ...extra },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export type LinkFilterQuery = { state?: 'active' | 'tombstoned'; role?: 'primary' | 'secondary' };
export const useLinks = (id: string, filter: LinkFilterQuery = {}) =>
  usePages(id, 'links', LinkListSchema, undefined, filter);
export const useOps = (id: string, status?: string) => usePages(id, 'ops', OpListSchema, status);
export const useConflicts = (id: string, status?: string) =>
  usePages(id, 'conflicts', ConflictListSchema, status);

function useRefresh(id: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: connectionKeys.detail(id) });
}

export function useUnlink(id: string) {
  const refresh = useRefresh(id);
  return useMutation({
    mutationFn: (linkId: string) => api.delete(`/api/v1/connections/${id}/links/${linkId}`),
    onSuccess: refresh,
  });
}

export function useRetryOp(id: string) {
  const refresh = useRefresh(id);
  return useMutation({
    mutationFn: (opId: string) => api.post(`/api/v1/connections/${id}/ops/${opId}/retry`, OpSchema),
    onSuccess: refresh,
  });
}

export function useResolveConflict(id: string) {
  const refresh = useRefresh(id);
  return useMutation({
    mutationFn: (v: { conflict: ConflictDto; keep: 'platform' | 'external' }) =>
      api.post(`/api/v1/connections/${id}/conflicts/${v.conflict.id}/resolve`, ConflictSchema, {
        keep: v.keep,
      }),
    onSuccess: refresh,
  });
}

export function useBindLink(id: string) {
  const refresh = useRefresh(id);
  return useMutation({
    mutationFn: (body: z.infer<typeof CreateLinkSchema>) =>
      api.post(`/api/v1/connections/${id}/links`, LinkSchema, body),
    onSuccess: refresh,
  });
}

export const useOutbound = (id: string) =>
  useQuery({
    queryKey: [...connectionKeys.detail(id), 'outbound'],
    queryFn: ({ signal }) =>
      api.get(`/api/v1/connections/${id}/outbound`, OutboundSchema, { signal }),
  });

export function useSetOutbound(id: string) {
  const refresh = useRefresh(id);
  return useMutation({
    mutationFn: (body: { enabled: boolean; deleteOnVoid?: boolean }) =>
      api.put(`/api/v1/connections/${id}/outbound`, OutboundSchema, body),
    onSuccess: refresh,
  });
}
