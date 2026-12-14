import { containsMatch, first, stmt } from '../../platform/db.ts';
import { RACE_BRANDING_READ, RACE_ORG_NAME } from './race-tags.ts';
import { type ScanReadAuthority, scanRead } from './repo-read-authority.ts';
import { type StaffScope, staffUsableParams, staffUsableSql } from './staff-usable.ts';

type Db = D1Database;

export const orgNameStmt = (db: Db, orgId: string) =>
  stmt(db, `${RACE_ORG_NAME} SELECT name FROM orgs WHERE id = ?`, [orgId]);

/** An org's name and stored branding, for a kiosk that boots from the type route. */
export const orgBrandOf = (db: Db, orgId: string) =>
  first<{ name: string; branding: string | null }>(
    db,
    'SELECT name, branding FROM orgs WHERE id = ?',
    [orgId],
  );

export const orgBrandingStmt = (db: Db, orgId: string) =>
  stmt(db, 'SELECT branding FROM orgs WHERE id = ?', [orgId]);

/** The actor's org branding, or no row when the actor's checks no longer hold. */
export const orgBrandingForActorStmt = (db: Db, auth: ScanReadAuthority) =>
  scanRead(
    db,
    auth,
    `${RACE_BRANDING_READ} SELECT (SELECT o.branding FROM orgs o WHERE o.id = ao.org_id) AS branding
     FROM ${auth.anchor} WHERE ${auth.present}`,
  );

/** The sign-in roster: bounded, so a large org never turns a session read into a full table scan. */
export const STAFF_ROSTER_LIMIT = 500;
const STAFF_SEARCH_LIMIT = 50;

/** One row past the limit tells the caller the roster was cut. Only approvers carry a role. */
export const staffListStmt = (db: Db, orgId: string, mode: StaffScope) =>
  stmt(
    db,
    `SELECT id, name, CASE WHEN role IN ('manager', 'desk') THEN role END AS role FROM scan_staff
     WHERE org_id = ? AND disabled_at IS NULL AND ${staffUsableSql(mode)} ORDER BY name COLLATE NOCASE, id LIMIT ?`,
    [orgId, ...staffUsableParams(mode), STAFF_ROSTER_LIMIT + 1],
  );

/** People whose name contains `q`, for a roster that was cut. No role: it is shown after sign-in. */
export const staffSearchStmt = (db: Db, orgId: string, q: string, mode: StaffScope) => {
  const match = containsMatch('name', q);
  return stmt(
    db,
    `SELECT id, name FROM scan_staff
     WHERE org_id = ? AND disabled_at IS NULL AND ${staffUsableSql(mode)} AND ${match.sql}
     ORDER BY name COLLATE NOCASE, id LIMIT ?`,
    [orgId, ...staffUsableParams(mode), ...match.params, STAFF_SEARCH_LIMIT],
  );
};

export const userNameStmt = (db: Db, userId: string) =>
  stmt(db, 'SELECT name, primary_email FROM users WHERE id = ?', [userId]);
