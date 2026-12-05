import { first } from '../../platform/db.ts';

/** The session columns these reads need (a `ScanningSessionRow` fits). */
type SessionKey = { id: string; org_id: string; mode: string; updated_at: number };

/** The later of the last change and the newest check-in of any device the session ever had. `s` is the session alias. */
export const lastActivitySql = (s: string) =>
  `max(${s}.updated_at, COALESCE((SELECT max(sc.last_seen_at) FROM scanning_devices d
    JOIN scanners sc ON sc.id=d.scanner_id WHERE d.session_id=${s}.id AND d.org_id=${s}.org_id), 0))`;

export async function sessionLastActivityAt(db: D1Database, row: SessionKey) {
  const r = await first<{ at: number }>(
    db,
    `SELECT ${lastActivitySql('s')} AS at FROM scanning_sessions s WHERE s.id=? AND s.org_id=?`,
    [row.id, row.org_id],
  );
  return r?.at ?? row.updated_at;
}

/** Help the archive will cancel: open, claimed or approved. */
export async function liveHelpCount(db: D1Database, row: SessionKey) {
  const r = await first<{ n: number }>(
    db,
    `SELECT count(*) AS n FROM scan_help_requests WHERE session_id=? AND org_id=? AND mode=?
      AND state IN ('open','claimed','approved')`,
    [row.id, row.org_id, row.mode],
  );
  return r?.n ?? 0;
}

/** The archive stamp of the session a scanner's device seat belongs to; null when it has no seat. */
export const scannerSessionArchive = (db: D1Database, scannerId: string, orgId: string) =>
  first<{ archived_at: number | null }>(
    db,
    `SELECT s.archived_at FROM scanning_devices d JOIN scanning_sessions s ON s.id = d.session_id AND s.org_id = d.org_id
     WHERE d.scanner_id = ? AND d.org_id = ?`,
    [scannerId, orgId],
  );
