import { useQuery } from '@tanstack/react-query';
import { OverageCapSchema } from '@/shared/contracts/billing-overage.ts';
import { api } from '@/web/lib/api.ts';

/** The org's overage cap and where the month stands. The hourly compute moves it slowly. */
export function useOverageCap(orgId: string | undefined) {
  return useQuery({
    queryKey: ['orgs', 'overage-cap', orgId ?? null],
    enabled: orgId !== undefined,
    retry: false,
    queryFn: ({ signal }) =>
      api.get(
        `/api/v1/orgs/${encodeURIComponent(orgId ?? '')}/billing/overage-cap`,
        OverageCapSchema,
        { signal },
      ),
    staleTime: 5 * 60_000,
  });
}
