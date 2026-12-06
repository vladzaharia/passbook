import { useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { OrgMembershipListSchema } from '../../../shared/contracts/org-membership.ts';
import { api } from '../../lib/api.ts';

/** The launcher is available only while this user has current scanning-management membership. `settled` is false until the memberships answered for this mount: nothing is shown or started before. */
export function useScanManageState(userId: string | undefined) {
  const memberships = useQuery({
    queryKey: ['scan', 'admin-orgs', userId],
    queryFn: ({ signal }) =>
      api.get('/api/v1/orgs/memberships/me', OrgMembershipListSchema, { signal }),
    enabled: !!userId,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  });
  // Latched: a focus refetch must not unsettle the screen and drop what the person picked.
  const latch = useRef<string | undefined>(undefined);
  if (!userId || (memberships.isFetchedAfterMount && !memberships.isFetching))
    latch.current = userId;
  const settled = !userId || latch.current === userId;
  const canManage =
    !!userId &&
    memberships.isSuccess &&
    memberships.isFetchedAfterMount &&
    !memberships.isFetching &&
    memberships.data.items.some(
      (membership) =>
        membership.userId === userId &&
        membership.revokedAt === null &&
        membership.capabilities.includes('scanning:manage'),
    );
  return { canManage, settled };
}
