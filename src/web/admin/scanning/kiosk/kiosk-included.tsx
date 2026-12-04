import { ENTITLEMENT_PRESETS } from '@/shared/contracts/entitlements/presets.ts';
import { entitledValue, entitlementDef } from '@/shared/contracts/entitlements/registry.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements/labels.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements/text.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { IncludedFromView } from '@/web/ui/included-from.tsx';

const KEY = 'scanning.selfCheckIn';

/** The first plan on the ladder that holds self check-in. */
function firstPlan() {
  const def = entitlementDef(KEY);
  for (const id of ENTITLEMENT_PRESETS) {
    if (id === 'legacy' || id === 'developer' || id === 'personal') continue;
    if (entitledValue(KEY, def.presets[id])) return { id, name: PRESET_LABEL[id] };
  }
  return { id: 'trial', name: PRESET_LABEL.trial };
}

/** The plan offer for a kiosk the plan no longer covers; with `org:manage` it leads to Upgrade. */
export function KioskIncluded({ orgId }: { orgId: string }) {
  const caps = useOrgScope().membership?.capabilities ?? [];
  return (
    <IncludedFromView
      plan={firstPlan()}
      line={ENTITLEMENT_LABEL[KEY]}
      canManage={caps.includes('org:manage')}
      planHref={`/admin/o/${orgId}/plan`}
    />
  );
}
