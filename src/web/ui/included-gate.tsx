import { ENTITLEMENT_PRESETS } from '@/shared/contracts/entitlements/presets.ts';
import {
  ENTITLEMENT_KEYS,
  type EntitlementKey,
  entitledValue,
  entitlementDef,
} from '@/shared/contracts/entitlements/registry.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements/labels.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements/text.ts';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { IncludedFromView } from './included-from.tsx';
import { StateView } from './state-view.tsx';

const isKey = (k: string): k is EntitlementKey => (ENTITLEMENT_KEYS as string[]).includes(k);

/** The first plan on the ladder that includes the feature (a level key: at least `want`). */
export function firstPlan(
  key: EntitlementKey,
  want?: string,
): { id: string; name: string } | undefined {
  const def = entitlementDef(key);
  for (const id of ENTITLEMENT_PRESETS) {
    if (id === 'legacy' || id === 'developer' || id === 'personal') continue;
    const value = def.presets[id];
    const on =
      def.kind === 'list' || (def.kind === 'level' && want === undefined)
        ? !!value
        : entitledValue(key, value, want);
    if (on) return { id, name: PRESET_LABEL[id] };
  }
  return undefined;
}

/** The plan-gated page of QueryFailed, split out so only a gated refusal loads it. */
export function IncludedGate({ feature, orgId }: { feature: string; orgId?: string | undefined }) {
  const plan = isKey(feature) ? firstPlan(feature) : undefined;
  if (!isKey(feature) || !plan) {
    return <StateView state="no-access" art="lock" title={STATE_COPY.forbidden} alert />;
  }
  return (
    <IncludedFromView
      plan={plan}
      line={ENTITLEMENT_LABEL[feature]}
      canManage={false}
      planHref={orgId ? `/admin/o/${orgId}/plan` : '/admin'}
    />
  );
}
