import type { Binds } from '../../platform/authority-principal.ts';
import { first } from '../../platform/db.ts';
import { rolesGranting } from '../orgs/access.ts';

const FLOOR_ROLES = {
  manager: () => rolesGranting('scanning:manage'),
  desk: () => [...rolesGranting('scanning:manage'), ...rolesGranting('passes:operate')],
};

export interface AdminApprover {
  membershipId: string;
  userAccessRevision: number;
  orgAccessRevision: number;
}

/**
 * An admin approver still stands: their membership is live and holds a role at or above the request's
 * floor, the user is active at the `access_revision` read with the approval, and the org is at its own.
 * Refers to the help row `h` of the enclosing statement.
 */
export function adminStands(b: Binds, a: AdminApprover, needs: 'manager' | 'desk'): string {
  const roles = [...new Set(FLOOR_ROLES[needs]())];
  return `h.decided_by_user_id IS NOT NULL AND h.decided_by_staff_id IS NULL AND EXISTS (
    SELECT 1 FROM org_memberships m JOIN users u ON u.id = m.user_id JOIN orgs o ON o.id = m.org_id
    WHERE m.id = ${b.bind(a.membershipId)} AND m.org_id = h.org_id AND m.user_id = h.decided_by_user_id
      AND m.revoked_at IS NULL AND u.status = 'active' AND u.access_revision = ${b.bind(a.userAccessRevision)}
      AND o.access_revision = ${b.bind(a.orgAccessRevision)}
      AND EXISTS (SELECT 1 FROM json_each(m.roles) r WHERE r.value IN (${roles.map((x) => b.bind(x)).join(',')})))`;
}

/** The admin's live membership, read to name it in the grant. */
export async function adminApproverOf(
  db: D1Database,
  orgId: string,
  userId: string,
): Promise<AdminApprover | null> {
  const row = await first<{ id: string; ua: number; oa: number }>(
    db,
    `SELECT m.id AS id, u.access_revision AS ua, o.access_revision AS oa
     FROM org_memberships m JOIN users u ON u.id = m.user_id JOIN orgs o ON o.id = m.org_id
     WHERE m.org_id = ? AND m.user_id = ? AND m.revoked_at IS NULL AND u.status = 'active'`,
    [orgId, userId],
  );
  return row
    ? { membershipId: row.id, userAccessRevision: row.ua, orgAccessRevision: row.oa }
    : null;
}
