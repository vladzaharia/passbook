import type { ScanRole } from '../../../shared/contracts/scan.ts';

export const MANAGE_HREF = '/admin/scanning';
/** A Manager PIN holder without a Polaris ID session signs in first, then lands on Manage. */
export const MANAGE_SIGN_IN_HREF = `/auth/oidc/start?next=${MANAGE_HREF}`;

/**
 * Manage: an admin principal or a Manager PIN holder; it needs a Polaris ID session, so without
 * one it goes through sign-in. Sign out of Polaris ID: an admin principal or any Polaris session.
 */
export function menuAccess(p: {
  principal: 'scanner' | 'admin';
  staffRole?: ScanRole | null;
  hasPolarisSession?: boolean;
}) {
  const session = p.principal === 'admin' || Boolean(p.hasPolarisSession);
  return {
    manage: p.principal === 'admin' || p.staffRole === 'manager',
    manageHref: session ? MANAGE_HREF : MANAGE_SIGN_IN_HREF,
    polarisSignOut: session,
  };
}
