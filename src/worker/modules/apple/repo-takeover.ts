import { all } from '../../platform/db.ts';

/**
 * A pass linked as a staff badge (an active scan_staff_badges row) is held to one device: removes every
 * other device's registration and returns their ids. Nothing happens for a pass that is not a badge.
 */
export async function dropOtherBadgeDevices(
  db: D1Database,
  passId: string,
  keepDeviceId: string,
): Promise<string[]> {
  const rows = await all<{ device_id: string }>(
    db,
    `DELETE FROM registrations WHERE pass_id = ? AND device_id != ?
       AND EXISTS (SELECT 1 FROM scan_staff_badges b WHERE b.pass_id = ? AND b.ended_at IS NULL)
     RETURNING device_id`,
    [passId, keepDeviceId, passId],
  );
  return rows.map((r) => r.device_id);
}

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

/**
 * The time of the latest takeover on the pass (`binding: 'moved'`), or null. There is no acknowledgement
 * record: a caller that must show it once keeps its own watermark.
 */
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
