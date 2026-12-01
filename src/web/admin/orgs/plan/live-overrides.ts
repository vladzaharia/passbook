import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { EntitlementItemDto } from '@/shared/contracts/entitlement-admin.ts';
import { featureKeys } from '../features/queries.ts';
import { type OverrideMap, overridesOf } from '../features/values.ts';

/** The overrides a save may send: the server refuses any whose end has passed. */
export function liveOverridesOf(items: readonly EntitlementItemDto[], now: number): OverrideMap {
  return Object.fromEntries(
    Object.entries(overridesOf(items)).filter(([, o]) => o.expiresAt === null || o.expiresAt > now),
  );
}

/** setTimeout's ceiling; a later end is picked up by the focus refetch. */
const MAX_DELAY = 2_147_483_647;

/** Reloads the org's entitlements when the next override ends, so the tab never saves against a stale list. */
export function useRefetchAtExpiry(orgId: string, items: readonly EntitlementItemDto[]) {
  const client = useQueryClient();
  const next = items.reduce<number | null>((soonest, i) => {
    const at = i.source === 'override' ? i.expiresAt : null;
    if (at === null || at <= Date.now()) return soonest;
    return soonest === null || at < soonest ? at : soonest;
  }, null);
  useEffect(() => {
    if (next === null) return;
    const timer = setTimeout(
      () => void client.invalidateQueries({ queryKey: featureKeys.org(orgId) }),
      Math.min(next - Date.now() + 50, MAX_DELAY),
    );
    return () => clearTimeout(timer);
  }, [client, orgId, next]);
}
