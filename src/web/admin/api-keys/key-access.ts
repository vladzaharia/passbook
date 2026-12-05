import type { OrgCapability } from '@/shared/contracts/org-membership.ts';
import { adminPresets, holdableScopes, selectedPreset } from '@/shared/developers-keys.ts';
import type { KeyForm } from './use-key-form.ts';

/** The presets this key could take now, and which one its scopes match; null for none. */
export function keyPresets(
  form: KeyForm,
  orgId: string | null,
  capabilities: readonly OrgCapability[] | null,
  developerOrg: boolean,
) {
  const holdable = holdableScopes(
    orgId === null ? 'platform' : form.kind,
    capabilities,
    form.keyMode,
    developerOrg,
  ).filter((s) => !form.cap || form.cap.scopes.includes(s));
  const presets = adminPresets(holdable, form.keyMode);
  return { holdable, presets, preset: selectedPreset(presets, form.scopes) };
}
