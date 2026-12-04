import type { ScanRole } from '../../../shared/contracts/scan.ts';

export const MANAGE_HREF = '/admin/scanning';
/** A Manager PIN holder without a Polaris ID session signs in first, then lands on Manage. */
export const MANAGE_SIGN_IN_HREF = `/login?next=${MANAGE_HREF}`;

const SESSIONS_HREF = `${MANAGE_HREF}?tab=sessions`;

/** Add scanner: the session's pairing sheet, else the sessions list; sign-in first without a session. */
function addScannerHref(session: boolean, workspace: Workspace | null | undefined): string {
  const target = workspace
    ? `/admin/o/${encodeURIComponent(workspace.orgId)}/scanning/sessions/${encodeURIComponent(workspace.sessionId)}?pair=1`
    : SESSIONS_HREF;
  return session ? target : `/login?next=${encodeURIComponent(target)}`;
}

interface Workspace {
  orgId: string;
  sessionId: string;
}

/**
 * Manage: an admin principal or a Manager PIN holder; it needs a Polaris ID session, so without
 * one it goes through sign-in. Sign out of Polaris ID: an admin principal or any Polaris session.
 */
export function menuAccess(p: {
  principal: 'scanner' | 'admin';
  staffRole?: ScanRole | null;
  hasPolarisSession?: boolean;
  workspace?: Workspace | null;
}) {
  const session = p.principal === 'admin' || Boolean(p.hasPolarisSession);
  return {
    manage: p.principal === 'admin' || p.staffRole === 'manager',
    manageHref: session ? MANAGE_HREF : MANAGE_SIGN_IN_HREF,
    addScannerHref: addScannerHref(session, p.workspace),
    polarisSignOut: session,
  };
}
