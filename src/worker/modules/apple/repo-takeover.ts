import { all, run } from '../../platform/db.ts';

/** The staff member an active badge on the pass belongs to, for the notice. */
export async function badgeStaffOf(
  db: D1Database,
  passId: string,
): Promise<{ orgId: string; staffName: string } | null> {
  const rows = await all<{ org_id: string; name: string }>(
    db,
    `SELECT b.org_id, s.name FROM scan_staff_badges b JOIN scan_staff s ON s.id = b.staff_id
     WHERE b.pass_id = ? AND b.ended_at IS NULL`,
    [passId],
  );
  const row = rows[0];
  return row ? { orgId: row.org_id, staffName: row.name } : null;
}

/** The time of the latest takeover on the pass (`binding: 'moved'`), or null. Whether the holder saw it: `badgeMoveAcknowledgedAt`. */
export async function latestBadgeMove(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<number | null> {
  const rows = await all<{ at: number }>(
    db,
    `SELECT at FROM pass_events
     WHERE pass_id = ? AND org_id = ? AND kind = 'device.unregistered'
       AND json_extract(data, '$.reason') = 'badge_takeover'
     ORDER BY at DESC, id DESC LIMIT 1`,
    [passId, orgId],
  );
  return rows[0]?.at ?? null;
}

/** The latest takeover on the pass the holder has not acknowledged (`binding: 'moved'`), or null. */
export async function unacknowledgedBadgeMove(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<number | null> {
  const rows = await all<{ at: number }>(
    db,
    `SELECT e.at FROM pass_events e
     WHERE e.pass_id = ? AND e.org_id = ? AND e.kind = 'device.unregistered'
       AND json_extract(e.data, '$.reason') = 'badge_takeover'
       AND e.at > COALESCE((SELECT a.acknowledged_at FROM badge_move_acks a WHERE a.pass_id = e.pass_id), -1)
     ORDER BY e.at DESC, e.id DESC LIMIT 1`,
    [passId, orgId],
  );
  return rows[0]?.at ?? null;
}

/** When the holder acknowledged the pass's takeover notice, or null. A takeover newer than this is unseen. */
export async function badgeMoveAcknowledgedAt(
  db: D1Database,
  passId: string,
): Promise<number | null> {
  const rows = await all<{ at: number }>(
    db,
    'SELECT acknowledged_at AS at FROM badge_move_acks WHERE pass_id = ?',
    [passId],
  );
  return rows[0]?.at ?? null;
}

/** Records that the holder saw the takeover; later takeovers are unseen again. */
export async function acknowledgeBadgeMove(
  db: D1Database,
  passId: string,
  now: number,
): Promise<void> {
  await run(
    db,
    `INSERT INTO badge_move_acks (pass_id, acknowledged_at) VALUES (?, ?)
     ON CONFLICT (pass_id) DO UPDATE SET acknowledged_at = MAX(acknowledged_at, excluded.acknowledged_at)`,
    [passId, now],
  );
}
