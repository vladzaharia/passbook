import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import {
  type CreateDataRequestSchema,
  MyDataRequestListSchema,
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
