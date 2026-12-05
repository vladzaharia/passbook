import { queryOptions, useQuery } from '@tanstack/react-query';
import { SessionResponseSchema } from '../../../shared/contracts/session.ts';
import { api } from '../../lib/api.ts';

export const platformSessionQuery = queryOptions({
  queryKey: ['scan', 'platform-session'] as const,
  queryFn: ({ signal }) => api.get('/api/v1/session', SessionResponseSchema, { signal }),
  staleTime: 15_000,
  retry: false,
});

/** A pairing credential alone does not grant access to the signed-in scanner entry. */
export function usePlatformSession() {
  const query = useQuery({ ...platformSessionQuery, refetchOnWindowFocus: true });
  return !query.isError && query.data?.authenticated ? query.data : null;
}
