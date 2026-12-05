import { SCANNER_NOTICE_RULE } from '../../../shared/contracts/status.ts';
import { first, stmt } from '../../platform/db.ts';
import type { PublicRow, PublicUpdateRow } from './repo-incidents.ts';

export interface OrgNoteRow extends PublicRow {
  audience: 'all' | 'orgs';
}

/**
 * Not withdrawn, and either for everyone or listing this organization. The only place the org id meets the
 * target table, so another org's targeted note cannot match. 'plans' is reserved and matches nothing.
 */
const VISIBLE = `n.withdrawn_at IS NULL AND (n.audience = 'all' OR
  (n.audience = 'orgs' AND EXISTS (SELECT 1 FROM status_incident_orgs t WHERE t.incident_id = n.id AND t.org_id = ?)))`;
const RECENT = `(n.resolved_at IS NULL OR n.resolved_at >= ?)`;
const OPEN_FIRST = `(n.resolved_at IS NULL) DESC, n.started_at DESC`;
const COLS = `n.id, n.title, n.component, n.status, n.impact, n.updated_at, n.resolved_at, n.started_at,
  n.title_edited_at, n.audience`;
const LIST_IDS = `SELECT n.id FROM status_incidents n WHERE ${VISIBLE} AND ${RECENT} ORDER BY ${OPEN_FIRST} LIMIT 20`;

/** One trip: the notes, their updates, and this person's dismissals. Keys pass no user and read none. */
export async function orgNoticeRows(
  db: D1Database,
  orgId: string,
  userId: string | null,
  since: number,
): Promise<{
  notes: OrgNoteRow[];
  updates: PublicUpdateRow[];
  dismissed: { incident_id: string; update_id: string }[];
}> {
  const [notes, updates, dismissed] = await db.batch([
    stmt(
      db,
      `SELECT ${COLS} FROM status_incidents n WHERE ${VISIBLE} AND ${RECENT} ORDER BY ${OPEN_FIRST} LIMIT 20`,
      [orgId, since],
    ),
    stmt(
      db,
      `SELECT id, incident_id, status, impact, body, posted_at, edited_at FROM status_incident_updates
       WHERE incident_id IN (${LIST_IDS}) ORDER BY posted_at DESC, id DESC`,
      [orgId, since],
    ),
    stmt(
      db,
      `SELECT d.incident_id, d.update_id FROM status_notice_dismissals d
       WHERE d.user_id = ? AND d.incident_id IN (${LIST_IDS})`,
      [userId ?? '', orgId, since],
    ),
  ]);
  return {
    notes: (notes?.results ?? []) as OrgNoteRow[],
    updates: (updates?.results ?? []) as PublicUpdateRow[],
    dismissed: (userId ? (dismissed?.results ?? []) : []) as {
      incident_id: string;
      update_id: string;
    }[],
  };
}

/**
 * Records a dismissal only while the note is visible to the org, is not an open outage, and `updateId` is still
 * its latest update: a lost race writes nothing and the caller reads the reason.
 */
export const dismissStmt = (
  db: D1Database,
  o: { orgId: string; userId: string; noticeId: string; updateId: string; at: number },
) =>
  stmt(
    db,
    `INSERT INTO status_notice_dismissals (user_id, incident_id, update_id, dismissed_at)
     SELECT ?, n.id, ?, ? FROM status_incidents n
     WHERE n.id = ? AND ${VISIBLE} AND NOT (n.impact = 'outage' AND n.resolved_at IS NULL)
       AND ? = (SELECT u.id FROM status_incident_updates u WHERE u.incident_id = n.id ORDER BY u.posted_at DESC, u.id DESC LIMIT 1)
     ON CONFLICT (user_id, incident_id) DO UPDATE SET update_id = excluded.update_id, dismissed_at = excluded.dismissed_at`,
    [o.userId, o.updateId, o.at, o.noticeId, o.orgId, o.updateId],
  );

/** Why a dismissal wrote nothing: the note's state as this org sees it, or null when it cannot see it. */
export async function noticeState(
  db: D1Database,
  orgId: string,
  noticeId: string,
): Promise<{ impact: string; resolved_at: number | null; latest: string | null } | null> {
  return first<{ impact: string; resolved_at: number | null; latest: string | null }>(
    db,
    `SELECT n.impact, n.resolved_at,
       (SELECT u.id FROM status_incident_updates u WHERE u.incident_id = n.id ORDER BY u.posted_at DESC, u.id DESC LIMIT 1) AS latest
     FROM status_incidents n WHERE n.id = ? AND ${VISIBLE}`,
    [noticeId, orgId],
  );
}

const SERIOUS = `n.component IS NULL OR n.component IN (${SCANNER_NOTICE_RULE.seriousOnly
  .flatMap((c) => (c === null ? [] : [c]))
  .map((c) => `'${c}'`)
  .join(', ')})`;
const ANY = SCANNER_NOTICE_RULE.anyImpact.map((c) => `'${c}'`).join(', ');

/**
 * The notices that change a door's job: open, visible to the org, and either on `scanning` or on the whole
 * service or `api` at degraded or outage. One statement, appended to the session batch.
 */
export const scannerNoticesStmt = (db: D1Database, orgId: string) =>
  stmt(
    db,
    `SELECT n.id, n.title, n.status, n.impact, n.updated_at,
       (SELECT u.body FROM status_incident_updates u WHERE u.incident_id = n.id ORDER BY u.posted_at DESC, u.id DESC LIMIT 1) AS body
     FROM status_incidents n
     WHERE ${VISIBLE} AND n.resolved_at IS NULL
       AND (n.component IN (${ANY}) OR ((${SERIOUS}) AND n.impact IN ('degraded', 'outage')))
     ORDER BY CASE n.impact WHEN 'outage' THEN 0 WHEN 'degraded' THEN 1 ELSE 2 END, n.updated_at DESC
     LIMIT 3`,
    [orgId],
  );
