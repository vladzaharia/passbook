import { all, first } from '../../platform/db.ts';

/** Connections the minute hook looks at per tick. */
export const REFRESH_SLICE = 25;

/**
 * One slice of enabled OAuth connections that are not waiting for a reconnect. The slice moves with `tick`,
 * so every connection is visited within `ceil(count / REFRESH_SLICE)` minutes.
 */
export async function oauthSlice(
  db: D1Database,
  tick: number,
  reconnectCode: string,
): Promise<{ id: string }[]> {
  const where = `FROM connection_oauth o JOIN connections c ON c.id = o.connection_id AND c.org_id = o.org_id
    WHERE c.enabled = 1 AND COALESCE(c.last_error_code, '') != ?`;
  const total =
    (await first<{ n: number }>(db, `SELECT COUNT(*) AS n ${where}`, [reconnectCode]))?.n ?? 0;
  if (total === 0) return [];
  const pages = Math.ceil(total / REFRESH_SLICE);
  return all<{ id: string }>(
    db,
    `SELECT o.connection_id AS id ${where} ORDER BY o.connection_id LIMIT ? OFFSET ?`,
    [reconnectCode, REFRESH_SLICE, (tick % pages) * REFRESH_SLICE],
  );
}
