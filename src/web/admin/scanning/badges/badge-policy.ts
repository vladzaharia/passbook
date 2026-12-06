import { useQuery } from '@tanstack/react-query';
import { type AssuranceLevel, staffPinLevel } from '@/shared/contracts/assurance.ts';
import { type BadgePolicy, BadgePolicySchema } from '@/shared/contracts/scan-badges.ts';
import { api } from '@/web/lib/api.ts';
import type { ScanStaff } from '../staff-dialogs.tsx';

export const badgePolicyKey = (orgId: string) => ['admin', 'scanning', 'badge-policy', orgId];

/** The org's badge policy; `undefined` while loading or without `org:read`. */
export function useBadgePolicy(orgId: string): BadgePolicy | undefined {
  return useQuery({
    queryKey: badgePolicyKey(orgId),
    retry: false,
    queryFn: ({ signal }) =>
      api.get('/api/v1/settings/badge-policy', BadgePolicySchema, { query: { orgId }, signal }),
  }).data;
}

/**
 * The highest level the person can sign in at: a ready badge with a personal PIN is High,
 * otherwise the staff PIN's level (High while badges are off, Medium once on).
 */
export function staffLevel(person: ScanStaff, policy: BadgePolicy): AssuranceLevel {
  if (policy.enabled && person.badgeState === 'ready' && person.badgePinSet) return 'high';
  return staffPinLevel(policy.enabled);
}
