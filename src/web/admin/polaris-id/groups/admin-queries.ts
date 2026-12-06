import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  GroupMemberListSchema,
  PlatformAdminMemberListSchema,
  PlatformAdminResultSchema,
} from '@/shared/contracts/idp-access.ts';
import { PLATFORM_ADMIN_COPY as C } from '@/shared/copy/platform-admin.ts';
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

/** The users group follows PassBook access; the list is read-only and pages by cursor. */
export function useUsersMembers() {
  return useInfiniteQuery(
    listQuery({
      queryKey: adminKeys.users,
      initialPageParam: undefined as string | undefined,
      retry: false,
      queryFn: ({ pageParam, signal }: { pageParam: string | undefined; signal: AbortSignal }) =>
        api.get(USERS_MEMBERS, GroupMemberListSchema, { query: { cursor: pageParam }, signal }),
      getNextPageParam: (last: { nextCursor: string | null }) => last.nextCursor ?? undefined,
    }),
  );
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
      // `subject`: an account with no PassBook user, taken out of the group by its Polaris ID subject.
      mutationFn: (v: { id: string; external?: boolean; subject?: boolean }) =>
        api.deleteJson(
          v.subject ? `${ADMIN_MEMBERS}/${encodeURIComponent(v.id)}` : userPath(v.id),
          PlatformAdminResultSchema,
          { query: v.external || v.subject ? { group: 'remove_external' } : {} },
        ),
      onSuccess: refresh,
    }),
  };
}

/**
 * Runs a sensitive write, then `onDone` with its result. A step-up refusal opens the dialog; Confirmed runs
 * the same call again as one click, and `onDone` follows that outcome too. Other errors go to the toast title.
 */
export async function withStepUp<T>(
  action: (typeof STEP_UP_ACTIONS)['grantAdmin' | 'revokeAdmin'],
  run: () => Promise<T>,
  onDone: (result: T) => void,
): Promise<void> {
  const attempt = async (): Promise<void> => {
    try {
      onDone(await run());
    } catch (cause) {
      if (!isStepUp(cause)) throw cause;
      requestStepUp({
        label: action.label,
        retry: {
          label: action.retry,
          run: () => attempt().catch((e) => toast.error(e, action.failed)),
        },
      });
    }
  };
  return attempt();
}

/** What a removal did: gone, still in the Polaris ID group, or queued for later. */
export function toastRemoved(result: { group: 'in' | 'queued' | 'external' | 'none' }): void {
  if (result.group === 'external') toast.warning(`${C.removed}. ${C.stillIn}`);
  else if (result.group === 'queued') toast.warning(`${C.removed}. ${C.queued}`);
  else toast.success(C.removed);
}
