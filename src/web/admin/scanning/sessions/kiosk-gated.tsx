import type { EntitlementKey } from '@/shared/contracts/entitlements/registry.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements/labels.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { IncludedFromView } from '@/web/ui/included-from.tsx';
import { firstPlan } from '@/web/ui/included-gate.tsx';

/** A step body for a feature the plan lacks: the plan's ticket and Upgrade for who can manage the plan. */
export function KioskGated({ feature, orgId }: { feature: EntitlementKey; orgId: string }) {
  const { membership } = useOrgScope();
  const plan = firstPlan(feature);
  if (!plan) return null;
  return (
    <IncludedFromView
      plan={plan}
      line={ENTITLEMENT_LABEL[feature]}
      canManage={membership?.capabilities.includes('org:manage') ?? false}
      planHref={`/admin/o/${orgId}/plan`}
    />
  );
}
