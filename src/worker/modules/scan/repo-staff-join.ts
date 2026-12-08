import type { Mode } from '../../../shared/contracts/common.ts';
import { all, first } from '../../platform/db.ts';
import { withinLimit } from '../../platform/entitlements.ts';
import { staffUsableSql } from './staff-usable.ts';

type Db = D1Database;

export interface LinkedSessionRow {
  staff_id: string;
  org_id: string;
  org_name: string;
  session_id: string | null;
  session_name: string | null;
  mode: Mode | null;
  time_zone: string | null;
}

const ACCESS_LIMIT = 500;

/**
 * The person's live staff links in active standard orgs, each with the org's active scanning sessions
 * (a link with none still appears, with a null session). Sandbox and personal orgs are never listed.
 */
export const linkedSessionRows = (db: Db, userId: string) =>
  all<LinkedSessionRow>(
    db,
    `SELECT st.id AS staff_id, o.id AS org_id, o.name AS org_name, ss.id AS session_id,
       ss.name AS session_name, ss.mode AS mode, ss.time_zone AS time_zone
     FROM scan_staff st
     JOIN users u ON u.id = st.user_id AND u.status = 'active'
     JOIN orgs o ON o.id = st.org_id AND o.status = 'active' AND o.kind = 'standard' AND o.personal_user_id IS NULL
     LEFT JOIN scanning_sessions ss ON ss.org_id = o.id AND ss.status = 'active'
       AND ss.archived_at IS NULL AND ss.deleted_at IS NULL
     WHERE st.user_id = ? AND st.disabled_at IS NULL
     ORDER BY o.name, o.id, ss.name, ss.id LIMIT ?`,
    [userId, ACCESS_LIMIT],
  );

export interface LinkStaffRow {
  id: string;
  auth_epoch: number;
}

/** The person's live link in this org: the staff row a join binds. Null when the person has none, or the org does not take links. */
export const liveLinkStaff = (db: Db, userId: string, orgId: string, mode: Mode) =>
  first<LinkStaffRow>(
    db,
    `SELECT st.id, st.auth_epoch FROM scan_staff st
     JOIN users u ON u.id = st.user_id AND u.status = 'active'
     JOIN orgs o ON o.id = st.org_id AND o.status = 'active' AND o.kind = 'standard' AND o.personal_user_id IS NULL
     WHERE st.user_id = ? AND st.org_id = ? AND st.disabled_at IS NULL AND ${staffUsableSql(mode, 'st')}`,
    [userId, orgId],
  );

/**
 * The person's live scan device in this session, whatever its device key: the cap allows one. A device an
 * admin switched to another role is not theirs to re-credential.
 */
export const liveLinkDevice = (db: Db, userId: string, sessionId: string) =>
  first<{ scanner_id: string }>(
    db,
    `SELECT sd.scanner_id FROM scanning_devices sd JOIN scanners sc ON sc.id = sd.scanner_id
     WHERE sd.staff_user_id = ? AND sd.session_id = ? AND sc.revoked_at IS NULL
       AND sc.device_role = 'scan' AND sc.kind = 'device'`,
    [userId, sessionId],
  );

/** A rebind adds no device: the org's other live scanners still fit the plan, so an over-plan org cannot keep re-credentialing. */
export const rebindSlot = (scannerId: string) =>
  withinLimit(
    'scanning.devices',
    'SELECT COUNT(*) FROM scanners sc WHERE sc.org_id = {org} AND sc.revoked_at IS NULL AND sc.id <> ?',
    [scannerId],
  );
