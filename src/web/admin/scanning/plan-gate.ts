import { useQuery } from '@tanstack/react-query';
import { OrgOwnEntitlementsSchema } from '@/shared/contracts/entitlement-admin.ts';
import { type EntitlementKey, entitledValue } from '@/shared/contracts/entitlements/registry.ts';
import { api } from '@/web/lib/api.ts';
import { useMode } from '@/web/lib/mode.ts';

/** Door approvals, Personal devices, ringing alerts and coverage ride one key. */
export const APPROVALS_KEY: EntitlementKey = 'scanning.approvals';

/**
 * Whether the org holds `key` now (a level key: at least `want`). True while unread or when the read fails (the server still
 * refuses), and always in Test, where the plan check is waived.
 */
export function useEntitled(
  orgId: string | undefined,
  key: EntitlementKey,
  want?: string,
): boolean {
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
  if (mode !== 'live' || !own.data) return true;
  const item = own.data.items.find((i) => i.key === key);
  return entitledValue(key, item?.value, want);
}
