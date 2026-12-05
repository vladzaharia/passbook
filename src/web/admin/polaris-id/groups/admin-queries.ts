import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  GroupMemberListSchema,
  PlatformAdminMemberListSchema,
  PlatformAdminResultSchema,
} from '@/shared/contracts/idp-access.ts';
import type { STEP_UP_ACTIONS } from '@/shared/copy/step-up-actions.ts';
import { api, listQuery } from '@/web/lib/api.ts';
import { isStepUp, requestStepUp } from '@/web/lib/step-up.ts';
import { toast } from '@/web/ui/index.ts';
import { IDP_KEY } from '../../idp/status-queries.ts';

const ADMIN_MEMBERS = '/api/v1/platform/idp/groups/platform_admin/members';
const USERS_MEMBERS = '/api/v1/platform/idp/groups/users/members';
const userPath = (id: string) => `/api/v1/users/${encodeURIComponent(id)}/platform-admin`;
export const adminKeys = {
  admins: [...IDP_KEY, 'platform-admins'] as const,
  users: [...IDP_KEY, 'users-members'] as const,
};

/** Platform admins: PassBook grants and accounts Polaris ID lists in the group. A 503 means the group cannot be read. */
export function usePlatformAdmins() {
  return useInfiniteQuery(
    listQuery({
      queryKey: adminKeys.admins,
      initialPageParam: undefined as string | undefined,
      retry: false,
      queryFn: ({ pageParam, signal }: { pageParam: string | undefined; signal: AbortSignal }) =>
        api.get(ADMIN_MEMBERS, PlatformAdminMemberListSchema, {
          query: { cursor: pageParam },
          signal,
        }),
      getNextPageParam: (last: { nextCursor: string | null }) => last.nextCursor ?? undefined,
    }),
  );
}

/** The users group follows PassBook access; the list is read-only. */
export function useUsersMembers(enabled = true) {
  return useQuery({
    queryKey: adminKeys.users,
    enabled,
    retry: false,
    queryFn: ({ signal }) => api.get(USERS_MEMBERS, GroupMemberListSchema, { signal }),
  });
}

/** Grant and confirm are one call; remove ends the grant, and `external` also leaves the Polaris ID group. */
export function useAdminActions() {
  const client = useQueryClient();
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: IDP_KEY }),
      client.invalidateQueries({ queryKey: ['users'] }),
    ]);
  return {
    grant: useMutation({
      mutationFn: (userId: string) => api.post(userPath(userId), PlatformAdminResultSchema),
      onSuccess: refresh,
    }),
    confirm: useMutation({
      mutationFn: (userId: string) =>
        api.post(ADMIN_MEMBERS, PlatformAdminResultSchema, { userId }),
      onSuccess: refresh,
    }),
    revoke: useMutation({
      mutationFn: (v: { userId: string; external?: boolean }) =>
        api.deleteJson(userPath(v.userId), PlatformAdminResultSchema, {
          query: v.external ? { group: 'remove_external' } : {},
        }),
      onSuccess: refresh,
    }),
  };
}

/**
 * Runs a sensitive write. A step-up refusal opens the dialog; Confirmed offers the same call again as one click.
 * Other errors go to the caller's toast title.
 */
export async function withStepUp<T>(
  action: (typeof STEP_UP_ACTIONS)['grantAdmin' | 'revokeAdmin'],
  run: () => Promise<T>,
): Promise<T | undefined> {
  const attempt = async (): Promise<T | undefined> => {
    try {
      return await run();
    } catch (cause) {
      if (!isStepUp(cause)) throw cause;
      requestStepUp({
        label: action.label,
        retry: {
          label: action.retry,
          run: () => attempt().catch((e) => toast.error(e, action.failed)),
        },
      });
      return undefined;
    }
  };
  return attempt();
}
