import type { ScanStaff } from './staff-dialogs.tsx';

/** A scan this recent counts as scanning now. */
export const SCANNING_NOW_MS = 15 * 60_000;

export type StaffFilter = 'all' | 'live' | 'action' | 'none';

export const isLive = (p: ScanStaff, now: number): boolean =>
  p.disabledAt === null && p.lastScan !== null && now - p.lastScan.at <= SCANNING_NOW_MS;

export const isLocked = (p: ScanStaff): boolean => p.locked || p.pinLockedToday;

export const needsAction = (p: ScanStaff): boolean =>
  p.disabledAt === null &&
  (isLocked(p) ||
    p.pinResetRequired ||
    p.badgeState === 'code_expired' ||
    p.badgeState === 'review');

export const hasNoBadge = (p: ScanStaff): boolean => !p.badgeState || p.badgeState === 'none';

export function matchesFilter(p: ScanStaff, filter: StaffFilter, now: number): boolean {
  if (filter === 'live') return isLive(p, now) && !isLocked(p);
  if (filter === 'action') return needsAction(p);
  if (filter === 'none') return hasNoBadge(p);
  return true;
}

export function presenceOf(p: ScanStaff, now: number) {
  if (p.disabledAt !== null) return 'disabled' as const;
  if (isLocked(p)) return 'locked' as const;
  return isLive(p, now) ? ('live' as const) : undefined;
}
