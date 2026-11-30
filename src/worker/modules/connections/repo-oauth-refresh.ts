import { all, first, run } from '../../platform/db.ts';

/** Connections the minute hook looks at per tick. */
export const REFRESH_SLICE = 25;

/** Only connections that ran this recently are refreshed ahead; an idle one refreshes on its next sync. */
export const ACTIVE_WINDOW_MS = 7 * 24 * 3_600_000;

/**
 * One slice of enabled, recently active OAuth connections that are not waiting for a reconnect. The slice moves
 * with `tick`, so every connection is visited within `ceil(count / REFRESH_SLICE)` minutes.
 */
export async function oauthSlice(
  db: D1Database,
  tick: number,
  now: number,
): Promise<{ id: string }[]> {
  const where = `FROM connection_oauth o JOIN connections c ON c.id = o.connection_id AND c.org_id = o.org_id
    WHERE c.enabled = 1 AND o.reconnect_at IS NULL AND c.last_run_at >= ?`;
  const since = now - ACTIVE_WINDOW_MS;
  const total = (await first<{ n: number }>(db, `SELECT COUNT(*) AS n ${where}`, [since]))?.n ?? 0;
  if (total === 0) return [];
  const pages = Math.ceil(total / REFRESH_SLICE);
  return all<{ id: string }>(
    db,
    `SELECT o.connection_id AS id ${where} ORDER BY o.connection_id LIMIT ? OFFSET ?`,
    [since, REFRESH_SLICE, (tick % pages) * REFRESH_SLICE],
  );
}

/** The vendor refused the refresh token: the mark survives every sync result and is cleared only by a new sign-in. */
export async function setReconnectMark(
  db: D1Database,
  c: { connectionId: string; orgId: string; now: number },
): Promise<void> {
  await run(
    db,
    'UPDATE connection_oauth SET reconnect_at = ? WHERE connection_id = ? AND org_id = ? AND reconnect_at IS NULL',
    [c.now, c.connectionId, c.orgId],
  );
}
