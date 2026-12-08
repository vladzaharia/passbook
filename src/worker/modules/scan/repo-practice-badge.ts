import { batch, stmt } from '../../platform/db.ts';

/**
 * Makes Drew's current practice pass the practice manager's badge, so the badge round scans a real manager
 * badge: links that point at a retired Drew pass end first (a staff member holds three at most), then the
 * current pass is linked unless it already is. One batch; a no-op without a practice manager or a Drew pass.
 */
export function linkPracticeBadge(
  db: D1Database,
  c: { orgId: string; liveSessionId: string; id: string; now: number },
): Promise<unknown> {
  const drew = `SELECT sp.pass_id FROM scan_practice_passes sp
     WHERE sp.org_id=? AND sp.live_session_id=? AND sp.persona_id='drew'
       AND sp.archived_at IS NULL AND sp.voided_at IS NULL`;
  return batch(db, [
    stmt(
      db,
      `UPDATE scan_staff_badges SET ended_at=?, end_cause='pass_removed'
       WHERE org_id=? AND ended_at IS NULL
         AND staff_id IN (SELECT id FROM scan_staff WHERE org_id=? AND practice=1)
         AND pass_id NOT IN (${drew})`,
      [c.now, c.orgId, c.orgId, c.orgId, c.liveSessionId],
    ),
    stmt(
      db,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_at)
       SELECT ?, sp.org_id, st.id, sp.pass_id, p.mode, ?
         FROM scan_practice_passes sp
         JOIN passes p ON p.id = sp.pass_id AND p.org_id = sp.org_id
         JOIN scan_staff st ON st.org_id = sp.org_id AND st.practice=1 AND st.disabled_at IS NULL
        WHERE sp.org_id=? AND sp.live_session_id=? AND sp.persona_id='drew'
          AND sp.archived_at IS NULL AND sp.voided_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM scan_staff_badges b WHERE b.pass_id = sp.pass_id AND b.ended_at IS NULL)
        LIMIT 1`,
      [c.id, c.now, c.orgId, c.liveSessionId],
    ),
  ]);
}
