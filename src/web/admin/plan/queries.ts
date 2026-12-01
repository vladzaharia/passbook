import { useQuery } from '@tanstack/react-query';
import { OrgOwnEntitlementsSchema } from '@/shared/contracts/entitlement-admin.ts';
import { OrgPlanSchema } from '@/shared/contracts/org-plan.ts';
import { UsageDailySchema, type UsageMeterName, UsageSchema } from '@/shared/contracts/usage.ts';
import { api } from '@/web/lib/api.ts';

const base = (orgId: string | undefined) => `/api/v1/orgs/${encodeURIComponent(orgId ?? '')}`;

/** The organization's plan: limits with use, features, footer. Use moves slowly, so a few minutes stale is fine. */
export function useOrgPlan(orgId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['orgs', 'plan', orgId ?? null],
    enabled: enabled && orgId !== undefined,
    queryFn: ({ signal }) => api.get(`${base(orgId)}/plan`, OrgPlanSchema, { signal }),
    staleTime: 5 * 60_000,
  });
}

/** This period's use: counted meters, and live passes as the busiest day. */
export function useOrgUsage(orgId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['orgs', 'usage', orgId ?? null],
    enabled: enabled && orgId !== undefined,
    queryFn: ({ signal }) => api.get(`${base(orgId)}/usage`, UsageSchema, { signal }),
    staleTime: 60_000,
  });
}

export function useOrgUsageDaily(orgId: string | undefined, meter: UsageMeterName, enabled = true) {
  return useQuery({
    queryKey: ['orgs', 'usage', orgId ?? null, 'daily', meter],
    enabled: enabled && orgId !== undefined,
    queryFn: ({ signal }) =>
      api.get(`${base(orgId)}/usage/daily?meter=${meter}`, UsageDailySchema, { signal }),
    staleTime: 60_000,
  });
}

/** Every entitlement the org has, with where it comes from. */
export function useOrgOwnEntitlements(orgId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['orgs', 'entitlements', orgId ?? null],
    enabled: enabled && orgId !== undefined,
    queryFn: ({ signal }) =>
      api.get(`${base(orgId)}/entitlements`, OrgOwnEntitlementsSchema, { signal }),
    staleTime: 5 * 60_000,
  });
}
