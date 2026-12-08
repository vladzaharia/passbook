import { useQuery } from '@tanstack/react-query';
import { OrgOwnEntitlementsSchema } from '@/shared/contracts/entitlement-admin.ts';
import { type EntitlementKey, entitledValue } from '@/shared/contracts/entitlements/registry.ts';
import { api } from '@/web/lib/api.ts';
import { useMode } from '@/web/lib/mode.ts';

/** Door approvals, Personal devices, ringing alerts and coverage ride one key. */
export const APPROVALS_KEY: EntitlementKey = 'scanning.approvals';

function useOwnEntitlements(orgId: string | undefined) {
  const mode = useMode();
  const own = useQuery({
    queryKey: ['orgs', 'entitlements', orgId ?? null, mode],
    enabled: orgId !== undefined && orgId !== '' && mode === 'live',
    queryFn: ({ signal }) =>
      api.get(
        `/api/v1/orgs/${encodeURIComponent(orgId ?? '')}/entitlements`,
        OrgOwnEntitlementsSchema,
        { signal },
      ),
    staleTime: 60_000,
  });
  const has = (key: EntitlementKey, want?: string) => {
    if (mode !== 'live' || !own.data) return true;
    return entitledValue(key, own.data.items.find((i) => i.key === key)?.value, want);
  };
  return { has, settled: mode !== 'live' || !own.isPending };
}

/**
 * Whether the org holds `key` now (a level key: at least `want`). True while unread or when the
 * read fails (the server still refuses), and always in Test, where the plan check is waived.
 */
export function useEntitled(
  orgId: string | undefined,
  key: EntitlementKey,
  want?: string,
): boolean {
  return useOwnEntitlements(orgId).has(key, want);
}

/** The same read for a default that must wait for the answer: `settled` once it is in or failed. */
export function useEntitlementsRead(orgId: string | undefined) {
  return useOwnEntitlements(orgId);
}
