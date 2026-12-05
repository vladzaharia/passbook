import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import {
  AdminIncidentSchema,
  type EditIncidentSchema,
  type EditIncidentUpdateSchema,
  type IncidentListQuerySchema,
  IncidentListSchema,
  type OpenIncidentSchema,
  type PostIncidentUpdateSchema,
  type ResolveIncidentSchema,
} from '@/shared/contracts/status.ts';
import { api } from '@/web/lib/api.ts';

const BASE = '/api/v1/status/incidents';
const path = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

export type AdminIncident = z.infer<typeof AdminIncidentSchema>;
/** The list filters as the URL carries them; cursor and limit belong to the query. */
export type IncidentFilters = Omit<z.input<typeof IncidentListQuerySchema>, 'cursor' | 'limit'>;

export const incidentKeys = {
  all: ['status', 'incidents'] as const,
  list: (f: IncidentFilters) => ['status', 'incidents', 'list', f] as const,
  detail: (id: string) => ['status', 'incidents', 'detail', id] as const,
};

export const INCIDENT_PAGE_SIZE = 25;

/** The incident list, newest page first; Load more fetches the next cursor. */
export function useIncidentPages(filters: IncidentFilters) {
  return useInfiniteQuery({
    queryKey: incidentKeys.list(filters),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api.get(BASE, IncidentListSchema, {
        query: { ...filters, cursor: pageParam, limit: INCIDENT_PAGE_SIZE },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: (previous) => previous,
    staleTime: 15_000,
  });
}

export function useIncident(id: string) {
  return useQuery({
    queryKey: incidentKeys.detail(id),
    queryFn: ({ signal }) => api.get(path(id), AdminIncidentSchema, { signal }),
    staleTime: 15_000,
  });
}

/** Every write refreshes the list and the open detail page. */
function useIncidentMutation<V>(run: (v: V) => Promise<AdminIncident>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => client.invalidateQueries({ queryKey: incidentKeys.all }),
  });
}

export function useOpenIncident() {
  return useIncidentMutation((body: z.input<typeof OpenIncidentSchema>) =>
    api.post(BASE, AdminIncidentSchema, body),
  );
}

export function usePostIncidentUpdate() {
  return useIncidentMutation(
    ({ id, ...body }: { id: string } & z.input<typeof PostIncidentUpdateSchema>) =>
      api.post(`${path(id)}/updates`, AdminIncidentSchema, body),
  );
}

export function useResolveIncident() {
  return useIncidentMutation(
    ({ id, ...body }: { id: string } & z.input<typeof ResolveIncidentSchema>) =>
      api.post(`${path(id)}/resolve`, AdminIncidentSchema, body),
  );
}

export function useEditIncident() {
  return useIncidentMutation(
    ({ id, ...body }: { id: string } & z.input<typeof EditIncidentSchema>) =>
      api.patch(path(id), AdminIncidentSchema, body),
  );
}

export function useEditIncidentUpdate() {
  return useIncidentMutation(
    ({
      id,
      updateId,
      ...body
    }: { id: string; updateId: string } & z.input<typeof EditIncidentUpdateSchema>) =>
      api.patch(`${path(id)}/updates/${encodeURIComponent(updateId)}`, AdminIncidentSchema, body),
  );
}

export function useWithdrawIncident() {
  return useIncidentMutation((id: string) => api.post(`${path(id)}/withdraw`, AdminIncidentSchema));
}
