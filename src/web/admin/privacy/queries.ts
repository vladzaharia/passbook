import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import {
  type AdminCreateDataRequestSchema,
  DataRequestPageSchema,
  DataRequestSchema,
  type DataRequestState,
  type DeclineDataRequestSchema,
  type ExtendDataRequestSchema,
} from '@/shared/contracts/data-requests.ts';
import { ReceiptFileSchema } from '@/shared/contracts/retention.ts';
import { api } from '@/web/lib/api.ts';

const BASE = '/api/v1/data-requests';
const root = (orgId: string) => ['data-requests', orgId] as const;
const scope = (orgId: string) => ({ query: { orgId } });

export function useDataRequests(orgId: string, state: DataRequestState | undefined) {
  return useInfiniteQuery({
    queryKey: [...root(orgId), 'list', state ?? 'all'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api.get(BASE, DataRequestPageSchema, {
        query: { orgId, state, cursor: pageParam, limit: 50 },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useDataRequest(orgId: string, id: string) {
  return useQuery({
    queryKey: [...root(orgId), 'detail', id],
    queryFn: ({ signal }) =>
      api.get(`${BASE}/${encodeURIComponent(id)}`, DataRequestSchema, {
        ...scope(orgId),
        signal,
      }),
  });
}

export function useRequestReceipt(orgId: string, id: string, enabled: boolean) {
  return useQuery({
    queryKey: [...root(orgId), 'receipt', id],
    enabled,
    queryFn: ({ signal }) =>
      api.get(`${BASE}/${encodeURIComponent(id)}/receipt`, ReceiptFileSchema, {
        ...scope(orgId),
        signal,
      }),
  });
}

export const receiptPath = (id: string, orgId: string) =>
  `${BASE}/${encodeURIComponent(id)}/receipt?orgId=${encodeURIComponent(orgId)}`;

type Action =
  | { kind: 'approve'; id: string; body: { rowVersion: number } }
  | { kind: 'decline'; id: string; body: z.infer<typeof DeclineDataRequestSchema> }
  | { kind: 'extend'; id: string; body: z.input<typeof ExtendDataRequestSchema> }
  | { kind: 'withdraw'; id: string; body: Record<string, never> };

/** One mutation for the four transitions; the lists and the request refetch after it. */
export function useRequestAction(orgId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, id, body }: Action) =>
      api.post(`${BASE}/${encodeURIComponent(id)}/${kind}`, DataRequestSchema, body, scope(orgId)),
    // A 409 on a stale row refetches it too, so the next try uses the current rowVersion.
    onSettled: () => client.invalidateQueries({ queryKey: root(orgId) }),
  });
}

export function useCreateRequest(orgId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: z.input<typeof AdminCreateDataRequestSchema>) =>
      api.post(BASE, DataRequestSchema, body, scope(orgId)),
    onSuccess: () => client.invalidateQueries({ queryKey: root(orgId) }),
  });
}
