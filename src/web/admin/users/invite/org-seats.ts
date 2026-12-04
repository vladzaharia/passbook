import { useQuery } from '@tanstack/react-query';
import { OrgPlanSchema } from '@/shared/contracts/org-plan.ts';
import { api } from '@/web/lib/api.ts';
import type { SeatState } from './provision-draft.ts';

export interface OrgSeats extends SeatState {
  plan: string | undefined;
  used: number | undefined;
  limit: number | null | undefined;
}

/** The console-user count of an existing organization against its plan (members and pending invitations). */
export function useOrgSeats(orgId: string | undefined, enabled: boolean): OrgSeats {
  const on = enabled && Boolean(orgId);
  const plan = useQuery({
    queryKey: ['platform', 'orgs', orgId, 'plan'],
    enabled: on,
    queryFn: ({ signal }) =>
      api.get(`/api/v1/platform/orgs/${encodeURIComponent(orgId ?? '')}/plan`, OrgPlanSchema, {
        signal,
      }),
  });
  const seat = plan.data?.limits.find((l) => l.key === 'members');
  const used = seat?.used ?? undefined;
  const limit = seat?.limit;
  return {
    plan: plan.data?.label ?? undefined,
    used,
    limit,
    loading: on && plan.isPending,
    full: typeof limit === 'number' && used !== undefined && used >= limit,
  };
}
