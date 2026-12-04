import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import {
  type CreateDataRequestSchema,
  MyDataRequestListSchema,
  MyDataRequestOrgsSchema,
  MyDataRequestSchema,
} from '@/shared/contracts/data-requests.ts';
import { api } from '@/web/lib/api.ts';

export const myRequestsKey = ['me', 'data-requests'] as const;
const BASE = '/api/v1/me/data-requests';

export const useMyRequests = () =>
  useQuery({
    queryKey: myRequestsKey,
    queryFn: ({ signal }) => api.get(BASE, MyDataRequestListSchema, { signal }),
  });

/** The organizations a request can be filed with, from the server: every org the holder has a pass in. */
export const useAskableOrgs = (enabled: boolean) =>
  useQuery({
    queryKey: [...myRequestsKey, 'orgs'],
    enabled,
    queryFn: ({ signal }) => api.get(`${BASE}/orgs`, MyDataRequestOrgsSchema, { signal }),
  });

export const exportPath = (id: string) => `${BASE}/${encodeURIComponent(id)}/export`;

export function useAskRequest() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: z.input<typeof CreateDataRequestSchema>) =>
      api.post(BASE, MyDataRequestSchema, body),
    onSuccess: () => client.invalidateQueries({ queryKey: myRequestsKey }),
  });
}

export function useWithdrawRequest() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post(`${BASE}/${encodeURIComponent(id)}/withdraw`, MyDataRequestSchema, {}),
    onSuccess: () => client.invalidateQueries({ queryKey: myRequestsKey }),
  });
}
