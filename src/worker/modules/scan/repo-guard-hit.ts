import { stmt } from '../../platform/db.ts';
import { HAS_SCREENS_SQL } from './repo-device.ts';
import { ADMIT_IDS, usable } from './repo-guard.ts';
import { COLUMNS as STAFF_COLUMNS } from './repo-staff.ts';
import { staffUsableAs } from './staff-usable.ts';

/** The one statement a guard-cache hit revalidates with, plus the staff row when the staff binding matters. */
export function hitStatements(
  db: D1Database,
  scannerId: string,
  orgId: string,
  sessionId: string | null,
  eventIds: string[],
  templateIds: string[],
  staffMatters: boolean,
): D1PreparedStatement[] {
  return [
    stmt(
      db,
      `SELECT revoked_at, credential_epoch, config_epoch, staff_id, staff_since, staff_auth_epoch,
         staff_seen_at, staff_confirmed_at, staff_until, paused_at, staff_via, staff_factor, staff_pin_kind, staff_badge_id,
         staff_badge_credential_generation, staff_badge_lifecycle_generation, staff_level, staff_step_level,
         staff_step_seen_at, token_hash, csrf_secret,
         ${HAS_SCREENS_SQL} AS has_screens,
         (SELECT status FROM orgs WHERE orgs.id=scanners.org_id) AS org_status,
         (SELECT config_epoch || ':' || status || ':' || updated_at || ':' || COALESCE(archived_at, '') || ':' || COALESCE(deleted_at, '')
            FROM scanning_sessions WHERE id = ?2) AS session_mark,
         (SELECT group_concat(id || ':' || config_epoch || ':' || COALESCE(archived_at, ''), '|')
            FROM (SELECT id, config_epoch, archived_at FROM scan_events
                  WHERE id IN (SELECT value FROM json_each(?3)) ORDER BY id)) AS events_mark,
         (SELECT group_concat(id, '|') FROM (SELECT t.id FROM scanners k
            JOIN templates t ON (t.org_id=k.org_id OR t.org_id IS NULL) AND t.status!='deleted'
              AND (t.id IN (SELECT value FROM json_each(?4)) OR t.id IN (${ADMIT_IDS})) AND ${usable('t.id')}
            WHERE k.id = ?1 ORDER BY t.id)) AS usable_mark
         FROM scanners WHERE id = ?1`,
      [scannerId, sessionId, JSON.stringify(eventIds), JSON.stringify(templateIds)],
    ),
    ...(staffMatters
      ? [
          stmt(
            db,
            `SELECT ${STAFF_COLUMNS} FROM scan_staff
               WHERE id = (SELECT staff_id FROM scanners WHERE id = ?1) AND org_id = ?2
                 AND ${staffUsableAs('(SELECT mode FROM scanners WHERE id = ?1)', '', '?1')}`,
            [scannerId, orgId],
          ),
        ]
      : []),
  ];
}
