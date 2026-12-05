import type { EntitlementKey } from '@/shared/contracts/entitlements/registry.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements/labels.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { IncludedFromView } from '@/web/ui/included-from.tsx';
import { firstPlan } from '@/web/ui/included-gate.tsx';
import { StateView } from '@/web/ui/state-view.tsx';

/** A step body for a feature the plan lacks: the plan's ticket and Upgrade for who manages billing. */
export function KioskGated({ feature, orgId }: { feature: EntitlementKey; orgId: string }) {
  const { membership } = useOrgScope();
  const plan = firstPlan(feature);
  if (!plan)
    return (
      <StateView size="inline" state="no-access" art="lock" title="Not included in your plan" />
    );
  return (
    <IncludedFromView
      plan={plan}
      line={ENTITLEMENT_LABEL[feature]}
      canManage={membership?.capabilities.includes('billing:manage') ?? false}
      planHref={`/admin/o/${orgId}/plan`}
    />
  );
}
