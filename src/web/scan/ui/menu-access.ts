import type { ScanRole } from '../../../shared/contracts/scan.ts';

export const MANAGE_HREF = '/admin/scanning';
/** A Manager PIN holder without a Polaris ID session signs in first, then lands on Manage. */
export const MANAGE_SIGN_IN_HREF = `/login?next=${MANAGE_HREF}`;

/** Add scanner: the workspace session's pairing sheet. */
function addScannerHref(workspace: Workspace): string {
  return `/admin/o/${encodeURIComponent(workspace.orgId)}/scanning/sessions/${encodeURIComponent(workspace.sessionId)}?pair=1`;
}

interface Workspace {
  orgId: string;
  sessionId: string;
}

/**
 * Manage: an admin principal or a Manager PIN holder; it needs a Polaris ID session, so without
 * one it goes through sign-in. Sign out of Polaris ID: an admin principal or any Polaris session.
 * Add scanner mints a pairing code, which the server allows only with `scanning:manage` in the
 * workspace's org (`manageGrant`): so it needs a session, a workspace and that grant.
 */
export function menuAccess(p: {
  principal: 'scanner' | 'admin';
  staffRole?: ScanRole | null;
  hasPolarisSession?: boolean;
  workspace?: Workspace | null;
  manageGrant?: boolean;
}) {
  const manage = p.principal === 'admin' || p.staffRole === 'manager';
  const session = p.principal === 'admin' || Boolean(p.hasPolarisSession);
  return {
    manage,
    manageHref: session ? MANAGE_HREF : MANAGE_SIGN_IN_HREF,
    addScanner: manage && session && Boolean(p.workspace && p.manageGrant),
    addScannerHref: p.workspace ? addScannerHref(p.workspace) : null,
    polarisSignOut: session,
  };
}
