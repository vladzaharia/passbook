import { useQuery } from '@tanstack/react-query';
import { type AssuranceLevel, staffPinLevel } from '@/shared/contracts/assurance.ts';
import { type BadgePolicy, BadgePolicySchema } from '@/shared/contracts/scan-badges.ts';
import { api } from '@/web/lib/api.ts';
import type { DataColumnDef } from '@/web/ui/data-table-meta.ts';
import { LevelMeter } from '@/web/ui/level-meter.tsx';
import type { ScanStaff } from '../staff-dialogs.tsx';
import { BADGE_ADMIN_COPY as C } from './badge-copy.ts';
import { OverridesMeter } from './overrides-meter.tsx';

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

/** Adds the Level column after the badge column; unchanged without a policy. */
export function withLevelColumn<T extends DataColumnDef<ScanStaff, never>>(
  columns: T[],
  policy: BadgePolicy | undefined,
): T[] {
  if (!policy) return columns;
  const level = {
    id: 'level',
    header: C.level,
    meta: { nowrap: true, hideBelow: 'md' },
    cell: ({ row }: { row: { original: ScanStaff } }) => (
      <LevelMeter compact level={staffLevel(row.original, policy)} />
    ),
  } as unknown as T;
  const overrides = {
    id: 'overrides',
    header: C.thisHour,
    meta: { nowrap: true, hideBelow: 'lg' },
    cell: ({ row }: { row: { original: ScanStaff } }) =>
      row.original.overridesThisHour === undefined ? null : (
        <OverridesMeter
          used={row.original.overridesThisHour}
          limit={policy.overrideBudgetPerHour}
        />
      ),
  } as unknown as T;
  const at = columns.findIndex((c) => c.id === 'badge');
  return at < 0
    ? [...columns, level, overrides]
    : [...columns.slice(0, at + 1), level, overrides, ...columns.slice(at + 1)];
}
