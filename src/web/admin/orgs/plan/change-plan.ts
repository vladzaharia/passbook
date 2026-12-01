import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PLAN_IDS } from '@/shared/catalog/types.ts';
import { OrgBillingSchema } from '@/shared/contracts/billing-accounts.ts';
import type { OrgEntitlementsDto } from '@/shared/contracts/entitlement-admin.ts';
import type { OrgPlanDto } from '@/shared/contracts/org-plan.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements.ts';
import { api } from '@/web/lib/api.ts';
import { useSetFeatures } from '../features/queries.ts';
import type { OverrideMap } from '../features/values.ts';

const labelOf = (preset: string) => (PRESET_LABEL as Record<string, string>)[preset] ?? preset;

export interface PlanChange {
  preset: string;
  overrides: OverrideMap;
}

/** The billing route sets catalog plans on an org that has a subscription; any other preset only moves the feature set. */
export const billedInterval = (plan: OrgPlanDto | undefined, preset: string) =>
  plan?.subscription && (PLAN_IDS as readonly string[]).includes(preset)
    ? plan.subscription.interval
    : null;

/**
 * Moves the plan. For a catalog plan the subscription moves first (the billing route), then the feature set
 * is saved with the same overrides so the tab agrees at once instead of waiting for the billing projection.
 */
export function useChangePlan(
  orgId: string,
  state: OrgEntitlementsDto,
  plan: OrgPlanDto | undefined,
) {
  const client = useQueryClient();
  const save = useSetFeatures(orgId, state.revision);
  return useMutation({
    mutationFn: async (change: PlanChange): Promise<string> => {
      const interval = billedInterval(plan, change.preset);
      if (interval) {
        try {
          await api.post(
            `/api/v1/platform/orgs/${encodeURIComponent(orgId)}/billing/plan`,
            OrgBillingSchema,
            { plan: change.preset, interval },
          );
        } finally {
          void client.invalidateQueries({ queryKey: ['platform', 'orgs', orgId] });
          for (const area of ['plan', 'usage', 'entitlements', 'detail'])
            void client.invalidateQueries({ queryKey: ['orgs', area, orgId] });
        }
      }
      await save.mutateAsync(change);
      return labelOf(change.preset);
    },
  });
}
