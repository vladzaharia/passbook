import type { EntitlementKey, EntitlementValue } from '@/shared/contracts/entitlements.ts';

export type InclusionSource = 'preset' | 'override';

/** One feature as the inclusions list shows it. */
export interface InclusionItem {
  key: EntitlementKey;
  value: EntitlementValue;
  source: InclusionSource;
}

interface HasItems {
  items: readonly { key: EntitlementKey; value: EntitlementValue; source: InclusionSource }[];
}

/** The org's own entitlements (`/orgs/{id}/entitlements`). */
export const fromOwn = (dto: HasItems): InclusionItem[] =>
  dto.items.map(({ key, value, source }) => ({ key, value, source }));

/** The platform view (`/platform/orgs/{id}/entitlements`). */
export const fromPlatform = (dto: HasItems): InclusionItem[] => fromOwn(dto);
