import { stmt } from '../../platform/db.ts';
import { HAS_SCREENS_SQL } from './repo-device.ts';
import { COLUMNS as STAFF_COLUMNS } from './repo-staff.ts';

/** The one statement a guard-cache hit revalidates with, plus the staff row when the staff binding matters. */
export function hitStatements(
  db: D1Database,
  scannerId: string,
  orgId: string,
  sessionId: string | null,
  eventIds: string[],
  staffMatters: boolean,
): D1PreparedStatement[] {
  return [
    stmt(
      db,
      `SELECT revoked_at, credential_epoch, config_epoch, staff_id, staff_since, staff_auth_epoch,
         staff_seen_at, staff_confirmed_at, staff_until, token_hash, csrf_secret,
         ${HAS_SCREENS_SQL} AS has_screens,
         (SELECT status FROM orgs WHERE orgs.id=scanners.org_id) AS org_status,
         (SELECT config_epoch || ':' || status || ':' || updated_at FROM scanning_sessions WHERE id = ?2) AS session_mark,
         (SELECT group_concat(id || ':' || config_epoch || ':' || COALESCE(archived_at, ''), '|')
            FROM (SELECT id, config_epoch, archived_at FROM scan_events
                  WHERE id IN (SELECT value FROM json_each(?3)) ORDER BY id)) AS events_mark
         FROM scanners WHERE id = ?1`,
      [scannerId, sessionId, JSON.stringify(eventIds)],
    ),
    ...(staffMatters
      ? [
          stmt(
            db,
            `SELECT ${STAFF_COLUMNS} FROM scan_staff
               WHERE id = (SELECT staff_id FROM scanners WHERE id = ?1) AND org_id = ?2`,
            [scannerId, orgId],
          ),
        ]
      : []),
  ];
}
