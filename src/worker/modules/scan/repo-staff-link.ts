import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { maxNow } from '../../platform/authority-expr.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import { staffPageSql } from './repo-staff-activity.ts';
import type { StaffPage } from './repo-staff-page.ts';

type Db = D1Database;

export interface LinkedUser {
  userId: string;
  name: string | null;
}

/** The active PassBook user who has this (normalized) email. */
export async function activeUserByEmail(
  db: Db,
  email: string,
): Promise<{ id: string; name: string | null } | null> {
  return first<{ id: string; name: string | null }>(
    db,
    `SELECT u.id, u.name FROM user_emails e JOIN users u ON u.id = e.user_id
     WHERE e.email = ? AND u.status = 'active'`,
    [email],
  );
}

/** Only a standard, non-personal org may link staff: a sandbox or personal org never gets the `staff` role. */
export async function orgTakesLinks(db: Db, orgId: string): Promise<boolean> {
  return !!(await first(
    db,
    "SELECT 1 AS x FROM orgs WHERE id = ? AND kind = 'standard' AND personal_user_id IS NULL",
    [orgId],
  ));
}

/** The live staff row of this org that already links the user, if any. */
export async function liveLinkOf(db: Db, orgId: string, userId: string): Promise<string | null> {
  const row = await first<{ id: string }>(
    db,
    'SELECT id FROM scan_staff WHERE org_id = ? AND user_id = ? AND disabled_at IS NULL',
    [orgId, userId],
  );
  return row?.id ?? null;
}

/** Who a staff row links to, whatever its state: null when unlinked. */
export async function staffLinkOf(db: Db, orgId: string, staffId: string) {
  const row = await first<{ user_id: string | null; name: string | null }>(
    db,
    `SELECT s.user_id, u.name FROM scan_staff s LEFT JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.org_id = ?`,
    [staffId, orgId],
  );
  return row?.user_id ? { userId: row.user_id, name: row.name } : null;
}

/** The live links of the staff list page's people, by staff id, from the roster's own page fragment. A revoked row shows none. */
export async function staffLinks(
  db: Db,
  orgId: string,
  page: StaffPage,
): Promise<Map<string, LinkedUser>> {
  const pg = staffPageSql(page);
  const rows = await all<{ id: string; user_id: string; name: string | null }>(
    db,
    `WITH pg AS (SELECT st.id FROM scan_staff st WHERE st.org_id = ?${pg.sql})
     SELECT s.id, s.user_id, u.name FROM scan_staff s JOIN users u ON u.id = s.user_id
     WHERE s.org_id = ? AND s.disabled_at IS NULL AND s.id IN (SELECT id FROM pg)`,
    [orgId, ...pg.params, orgId],
  );
  return new Map(rows.map((r) => [r.id, { userId: r.user_id, name: r.name }]));
}

/** Sets or clears `user_id`; the grant's epoch check has already ruled out a revoked row. */
export const addStaffLinkSet = (
  g: Grant,
  id: string,
  userId: string | null,
  now: number,
): GrantedStatement =>
  g.update('scan_staff', {
    set: { user_id: userId, updated_at: maxNow(now) },
    where: { id },
    require: 'one',
  });

/**
 * Ends every live link of a user, in every org: offboarding must not leave `staff` to return on re-enable.
 * Each link ended leaves one `scan_staff.unlink` audit row, with the reason.
 */
export async function clearLinksOfUser(
  ctx: Pick<ServiceContext, 'env' | 'clock' | 'requestId' | 'via'>,
  userId: string,
  actorId: string,
): Promise<void> {
  const db = ctx.env.DB;
  const rows = await all<{ id: string; org_id: string }>(
    db,
    'SELECT id, org_id FROM scan_staff WHERE user_id = ?',
    [userId],
  );
  if (rows.length === 0) return;
  const now = ctx.clock.now();
  await db.batch([
    ...rows.map((r) =>
      auditStmt(db, ctx, {
        orgId: r.org_id,
        actorType: 'user',
        actorId,
        action: 'scan_staff.unlink',
        targetType: 'scan_staff',
        targetId: r.id,
        detail: { userId, reason: 'offboard' },
      }),
    ),
    db
      .prepare(
        'UPDATE scan_staff SET user_id = NULL, updated_at = MAX(updated_at, ?) WHERE user_id = ?',
      )
      .bind(now, userId),
  ]);
}
