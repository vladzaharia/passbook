import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { OrgBillingSchema } from '@/shared/contracts/billing-accounts.ts';
import type { OrgEntitlementsDto } from '@/shared/contracts/entitlement-admin.ts';
import type { OrgPlanDto } from '@/shared/contracts/org-plan.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements.ts';
import { api } from '@/web/lib/api.ts';
import { errorMessage, isApiError, UserMessageError } from '@/web/lib/errors.ts';
import { featureKeys, useSetFeatures } from '../features/queries.ts';
import type { OverrideMap } from '../features/values.ts';
import { billingEffect, type CatalogPrice, footerRefusal } from './plan-billing.ts';

const labelOf = (preset: string) => (PRESET_LABEL as Record<string, string>)[preset] ?? preset;

export interface PlanChange {
  preset: string;
  overrides: OverrideMap;
}

/** A write that failed after the subscription had moved: the dialog offers a retry of the feature write. */
export class FeaturesNotSaved extends UserMessageError {}

/**
 * Moves the plan. Everything the feature write would refuse is checked first, so billing never moves for a
 * change that cannot finish. For a catalog plan the subscription moves (the billing route), then the feature
 * set is saved with the same overrides so the tab agrees at once instead of waiting for the billing projection.
 */
export function useChangePlan(
  orgId: string,
  state: OrgEntitlementsDto,
  plan: OrgPlanDto | undefined,
  catalog: readonly CatalogPrice[] | undefined,
) {
  const client = useQueryClient();
  const save = useSetFeatures(orgId, state.revision);
  const moved = useRef<string | null>(null);
  const invalidate = () => {
    for (const key of [['audit'], ['orgs', 'list'], ['orgs', 'pages'], ['platform', 'orgs', orgId]])
      void client.invalidateQueries({ queryKey: key });
    for (const area of ['plan', 'usage', 'entitlements', 'detail'])
      void client.invalidateQueries({ queryKey: ['orgs', area, orgId] });
  };
  const mutation = useMutation({
    mutationFn: async (change: PlanChange): Promise<string> => {
      if (!plan) throw new UserMessageError('The plan is still loading. Try again in a moment.');
      const target = state.presets.find((p) => p.preset === change.preset);
      const refused = target ? footerRefusal(target, change.overrides) : null;
      if (refused) throw new UserMessageError(refused);
      const effect = billingEffect(plan, catalog, change.preset);
      if (effect === 'unknown')
        throw new UserMessageError('Plan prices are not loaded. Try again in a moment.');
      if (effect.kind === 'quote')
        throw new UserMessageError(`${effect.plan} is priced by quote. Send a quote first.`);
      const label = labelOf(change.preset);
      if (effect.kind !== 'none' && moved.current !== change.preset) {
        try {
          await api.post(
            `/api/v1/platform/orgs/${encodeURIComponent(orgId)}/billing/plan`,
            OrgBillingSchema,
            {
              plan: change.preset,
              interval: effect.interval,
            },
          );
          moved.current = change.preset;
        } finally {
          invalidate();
        }
      }
      try {
        await save.mutateAsync(change);
      } catch (cause) {
        if (isApiError(cause) && cause.isConflict) {
          await client.refetchQueries({ queryKey: featureKeys.org(orgId), exact: true });
          const now = client.getQueryData<OrgEntitlementsDto>(featureKeys.org(orgId));
          if (now?.preset === change.preset) {
            moved.current = null;
            invalidate();
            return label;
          }
        }
        if (moved.current === change.preset)
          throw new FeaturesNotSaved(
            `Subscription moved to ${label}. Features not saved: ${errorMessage(cause)}`,
          );
        throw cause;
      }
      moved.current = null;
      return label;
    },
  });
  /** Forgets a subscription move once the dialog closes, so a reopened dialog posts again. */
  const reset = () => {
    moved.current = null;
    mutation.reset();
  };
  return { mutateAsync: mutation.mutateAsync, reset };
}
