import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MANAGED_ID_ADDON } from '@/shared/catalog/v1-addons.ts';
import {
  PlanChangePreviewSchema,
  PlanChangeResultSchema,
} from '@/shared/contracts/billing-plan-change.ts';
import { api } from '@/web/lib/api.ts';

const base = (orgId: string) => `/api/v1/orgs/${encodeURIComponent(orgId)}/billing`;

/** What switching to `plan` does; a refusal (OVER_NEW_LIMIT) is the query's error, with the objects in its issues. */
export function useSwitchPreview(orgId: string, plan: string | null) {
  return useQuery({
    queryKey: ['orgs', 'plan-switch', orgId, plan],
    enabled: plan !== null,
    retry: false,
    staleTime: 0,
    queryFn: ({ signal }) =>
      api.get(`${base(orgId)}/plan-change/preview`, PlanChangePreviewSchema, {
        query: { plan: plan ?? '', interval: 'month' },
        signal,
      }),
  });
}

export function useSwitchPlan(orgId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { plan: string; keep: number }) =>
      api.post(`${base(orgId)}/plan-change`, PlanChangeResultSchema, {
        plan: input.plan,
        interval: 'month',
        ...(input.keep > 0
          ? { keepAddons: [{ addonId: MANAGED_ID_ADDON, quantity: input.keep }] }
          : {}),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['orgs'] }),
  });
}
