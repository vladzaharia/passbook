import { useQuery } from '@tanstack/react-query';
import { OrgPlanSchema } from '@/shared/contracts/org-plan.ts';
import { UsageDailySchema, type UsageMeterName, UsageSchema } from '@/shared/contracts/usage.ts';
import { api } from '@/web/lib/api.ts';
import { useCatalogVersion, useCatalogVersions } from '../../platform/catalog/queries.ts';

const base = (orgId: string) => `/api/v1/platform/orgs/${encodeURIComponent(orgId)}`;

/** The org's plan as the org sees it, read by platform staff. */
export function usePlatformOrgPlan(orgId: string) {
  return useQuery({
    queryKey: ['platform', 'orgs', orgId, 'plan'],
    queryFn: ({ signal }) => api.get(`${base(orgId)}/plan`, OrgPlanSchema, { signal }),
  });
}

export function usePlatformOrgUsage(orgId: string, enabled = true) {
  return useQuery({
    queryKey: ['platform', 'orgs', orgId, 'usage'],
    enabled,
    queryFn: ({ signal }) => api.get(`${base(orgId)}/usage`, UsageSchema, { signal }),
    staleTime: 60_000,
  });
}

export function usePlatformOrgUsageDaily(orgId: string, meter: UsageMeterName, enabled = true) {
  return useQuery({
    queryKey: ['platform', 'orgs', orgId, 'usage', 'daily', meter],
    enabled,
    queryFn: ({ signal }) =>
      api.get(`${base(orgId)}/usage/daily?meter=${meter}`, UsageDailySchema, { signal }),
    staleTime: 60_000,
  });
}

/** The plans of the newest published catalog version: what the billing route sells from. */
export function usePublishedCatalogPlans() {
  const versions = useCatalogVersions();
  const published = versions.data?.items.find((v) => v.status === 'published');
  const version = useCatalogVersion(published?.version);
  const failed = versions.data ? version : versions;
  return {
    plans: version.data?.plans,
    error: failed.error,
    isError: failed.isError,
    retry: () => failed.refetch(),
  };
}
