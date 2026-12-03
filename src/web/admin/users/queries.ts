import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { OkSchema } from '@/shared/contracts/common.ts';
import {
  type PlatformInvitation,
  PlatformInvitationCreatedSchema,
  PlatformInvitationListSchema,
} from '@/shared/contracts/platform-invitations.ts';
import {
  UserDetailSchema,
  UserListSchema,
  UserPassListSchema,
  UserSchema,
} from '@/shared/contracts/users.ts';
import { api, listQuery } from '@/web/lib/api.ts';

export interface UserFilters {
  q?: string | undefined;
  status?: 'active' | 'disabled' | undefined;
}

export function useUserList(filters: UserFilters) {
  return useInfiniteQuery(
    listQuery({
      queryKey: ['users', 'list', filters.q ?? '', filters.status ?? ''],
      initialPageParam: undefined as string | undefined,
      queryFn: ({ pageParam, signal }: { pageParam: string | undefined; signal: AbortSignal }) =>
        api.get('/api/v1/users', UserListSchema, {
          query: { q: filters.q, status: filters.status, cursor: pageParam, limit: 50 },
          signal,
        }),
      getNextPageParam: (last: { nextCursor: string | null }) => last.nextCursor ?? undefined,
    }),
  );
}

const detailKey = (id: string) => ['users', 'detail', id] as const;
const path = (id: string) => `/api/v1/users/${encodeURIComponent(id)}`;

export function useUser(id: string) {
  return useQuery({
    queryKey: detailKey(id),
    queryFn: ({ signal }) => api.get(path(id), UserDetailSchema, { signal }),
  });
}

export function useUserPasses(id: string) {
  return useInfiniteQuery(
    listQuery({
      queryKey: ['users', 'passes', id],
      initialPageParam: undefined as string | undefined,
      queryFn: ({ pageParam, signal }: { pageParam: string | undefined; signal: AbortSignal }) =>
        api.get(`${path(id)}/passes`, UserPassListSchema, {
          query: { cursor: pageParam, limit: 50 },
          signal,
        }),
      getNextPageParam: (last: { nextCursor: string | null }) => last.nextCursor ?? undefined,
      // Each read is audited: no refetch on focus, and a page stays fresh for a while.
      staleTime: 5 * 60_000,
      refetchOnWindowFocus: false,
    }),
  );
}

export function useUserMutations(id: string) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ['users'] });
  const setDetail = (data: unknown) => {
    client.setQueryData(detailKey(id), data);
    void client.invalidateQueries({ queryKey: ['users', 'list'] });
  };
  const emailPath = (email: string) => `${path(id)}/emails/${encodeURIComponent(email)}`;
  return {
    setStatus: useMutation({
      mutationFn: (status: 'active' | 'disabled') => api.patch(path(id), UserSchema, { status }),
      onSuccess: refresh,
    }),
    revokeSessions: useMutation({
      mutationFn: () => api.post(`${path(id)}/sessions/revoke`, OkSchema),
      onSuccess: refresh,
    }),
    revokeSession: useMutation({
      mutationFn: (sessionId: string) =>
        api.delete(`${path(id)}/sessions/${encodeURIComponent(sessionId)}`),
    }),
    addEmail: useMutation({
      mutationFn: (email: string) => api.post(`${path(id)}/emails`, UserDetailSchema, { email }),
      onSuccess: setDetail,
    }),
    removeEmail: useMutation({
      mutationFn: (email: string) => api.delete(emailPath(email)),
      onSuccess: refresh,
    }),
    makePrimary: useMutation({
      mutationFn: (email: string) => api.post(`${emailPath(email)}/primary`, UserDetailSchema),
      onSuccess: setDetail,
    }),
  };
}

export type PendingState = PlatformInvitation['state'];

export function usePlatformInvitations(state: PendingState) {
  return useInfiniteQuery(
    listQuery({
      queryKey: ['users', 'pending', state],
      initialPageParam: undefined as string | undefined,
      queryFn: ({ pageParam, signal }: { pageParam: string | undefined; signal: AbortSignal }) =>
        api.get('/api/v1/platform/invitations', PlatformInvitationListSchema, {
          query: { state, cursor: pageParam, limit: 50 },
          signal,
        }),
      getNextPageParam: (last: { nextCursor: string | null }) => last.nextCursor ?? undefined,
    }),
  );
}

export function usePlatformInvitationActions() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ['users', 'pending'] });
  const base = (id: string) => `/api/v1/platform/invitations/${encodeURIComponent(id)}`;
  return {
    resend: useMutation({
      mutationFn: (id: string) =>
        api.post(`${base(id)}/resend`, PlatformInvitationCreatedSchema, undefined),
      onSuccess: refresh,
    }),
    revoke: useMutation({
      mutationFn: (id: string) => api.delete(base(id)),
      onSuccess: refresh,
    }),
  };
}
