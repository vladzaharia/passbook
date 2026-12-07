import { useQueries } from '@tanstack/react-query';
import { OrgPlanSchema } from '@/shared/contracts/org-plan.ts';
import { api } from '@/web/lib/api.ts';
import type { SeatState } from './provision-draft.ts';

export interface OrgSeats extends SeatState {
  plan: string | undefined;
  used: number | undefined;
  limit: number | null | undefined;
}

/** Console users and staff of an existing organization against its plan. */
export interface RowSeats {
  members: OrgSeats;
  staff: OrgSeats;
}

const idle: OrgSeats = {
  plan: undefined,
  used: undefined,
  limit: undefined,
  loading: false,
  full: false,
};

/** One entry per row, in order; a row without an existing organization has none. */
export function useRowSeats(orgIds: readonly (string | undefined)[]): RowSeats[] {
  const results = useQueries({
    queries: orgIds.map((orgId) => ({
      queryKey: ['platform', 'orgs', orgId, 'plan'],
      enabled: Boolean(orgId),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get(`/api/v1/platform/orgs/${encodeURIComponent(orgId ?? '')}/plan`, OrgPlanSchema, {
          signal,
        }),
    })),
  });
  return results.map((plan, i) => {
    if (!orgIds[i]) return { members: idle, staff: idle };
    const of = (key: string): OrgSeats => {
      const seat = plan.data?.limits.find((l) => l.key === key);
      const used = seat?.used ?? undefined;
      const limit = seat?.limit;
      return {
        plan: plan.data?.label ?? undefined,
        used,
        limit,
        loading: plan.isPending,
        full: typeof limit === 'number' && used !== undefined && used >= limit,
      };
    };
    return { members: of('members'), staff: of('scanning.staff') };
  });
}
