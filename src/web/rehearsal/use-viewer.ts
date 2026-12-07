import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { OrgOwnEntitlementsSchema } from '../../shared/contracts/entitlement-admin.ts';
import {
  type EntitlementKey,
  entitledValue,
} from '../../shared/contracts/entitlements/registry.ts';
import { api } from '../lib/api.ts';
import { useAdminScope, useOrgScope } from '../lib/org-filter.tsx';
import type { Viewer } from './access.ts';

/** Who is looking at Rehearsal here: scope, capabilities, sandbox, and the org's plan; null off the console. */
export function useViewer(): Viewer | null {
  const scope = useAdminScope();
  const { membership } = useOrgScope();
  const orgId = scope?.kind === 'org' ? scope.orgId : undefined;
  const own = useQuery({
    queryKey: ['orgs', 'entitlements', orgId ?? null, 'live'],
    enabled: orgId !== undefined,
    queryFn: ({ signal }) =>
      api.get(
        `/api/v1/orgs/${encodeURIComponent(orgId ?? '')}/entitlements`,
        OrgOwnEntitlementsSchema,
        {
          signal,
        },
      ),
    staleTime: 60_000,
  });
  const items = own.data?.items;
  // A lesson runs in Test, where the plan check is waived; unread data shows the tile.
  const entitled = useCallback(
    (key: EntitlementKey) => {
      if (!items) return true;
      return entitledValue(key, items.find((i) => i.key === key)?.value);
    },
    [items],
  );
  const kind = scope?.kind === 'org' ? 'org' : scope?.kind === 'platform' ? 'platform' : null;
  const caps = membership?.capabilities;
  const sandbox = membership?.testOnly === true;
  return useMemo(
    () => (kind ? { kind, caps: caps ?? [], sandbox, entitled } : null),
    [kind, caps, sandbox, entitled],
  );
}
