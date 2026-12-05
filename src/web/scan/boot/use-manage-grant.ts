import { useQuery } from '@tanstack/react-query';
import { OrgMembershipListSchema } from '../../../shared/contracts/org-membership.ts';
import { api } from '../../lib/api.ts';

/** The pairing routes need `scanning:manage` in the session's org: true only with an active grant. */
export function useManageGrant(orgId: string | undefined, enabled: boolean) {
  const query = useQuery({
    queryKey: ['scan', 'manage-grant'],
    queryFn: ({ signal }) =>
      api.get('/api/v1/orgs/memberships/me', OrgMembershipListSchema, { signal }),
    enabled: enabled && Boolean(orgId),
    staleTime: 15_000,
    retry: false,
  });
  return Boolean(
    orgId &&
      query.data?.items.some(
        (m) =>
          m.orgId === orgId && m.revokedAt === null && m.capabilities.includes('scanning:manage'),
      ),
  );
}
