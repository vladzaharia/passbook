import { ENTITLEMENT_PRESETS } from '@/shared/contracts/entitlements/presets.ts';
import { entitlementDef } from '@/shared/contracts/entitlements/registry.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements/text.ts';

/** The first plan whose connector list names this type (or everything). */
export function planIncluding(type: string): { id: string; name: string } | undefined {
  const def = entitlementDef('connectors');
  for (const id of ENTITLEMENT_PRESETS) {
    if (id === 'legacy' || id === 'developer') continue;
    const list = def.presets[id];
    if (
      Array.isArray(list) &&
      (list.includes('*') || list.includes(type) || list.includes(`${type}/*`))
    )
      return { id, name: PRESET_LABEL[id] };
  }
  return undefined;
}
