import type { ScanRole } from '../../../shared/contracts/scan.ts';

export const MANAGE_HREF = '/admin/scanning';

/** Manage: a Manager PIN holder or an admin principal. Sign out of Polaris ID: an admin session. */
export function menuAccess(p: { principal: 'scanner' | 'admin'; staffRole?: ScanRole | null }) {
  return {
    manage: p.principal === 'admin' || p.staffRole === 'manager',
    polarisSignOut: p.principal === 'admin',
  };
}
