import { all } from '../../platform/db.ts';

export interface UnacceptedWalkIn {
  passId: string;
  orgId: string;
}

/**
 * Active walk-in passes issued in `[from, to)` whose kiosk requires agreements and that hold no acceptance. A walk-in
 * is a pass whose `pass.issued` event came from a scanner with source `kiosk`; the acceptance batch is all-or-nothing,
 * so none at all is the failure signature. Org and mode come from the pass, the scanner must match both.
 */
export async function unacceptedWalkIns(
  db: D1Database,
  q: { from: number; to: number; limit: number },
): Promise<UnacceptedWalkIn[]> {
  const rows = await all<{ id: string; org_id: string }>(
    db,
    `SELECT p.id, p.org_id
       FROM pass_events e
       JOIN passes p ON p.id = e.pass_id AND p.org_id = e.org_id AND p.mode = e.mode
       JOIN scanners s ON s.id = e.actor_id AND s.org_id = p.org_id AND s.mode = p.mode
      WHERE e.at >= ? AND e.at < ? AND e.kind = 'pass.issued' AND e.actor_type = 'scanner'
        AND json_extract(e.data, '$.source') = 'kiosk'
        AND p.status = 'active' AND p.deleted_at IS NULL AND p.removed_at IS NULL
        AND json_array_length(json_extract(s.settings, '$.kiosk.walkIn.agreementIds')) > 0
        AND NOT EXISTS (
          SELECT 1 FROM scan_agreement_acceptances a WHERE a.org_id = p.org_id AND a.pass_id = p.id)
      ORDER BY e.at, p.id
      LIMIT ?`,
    [q.from, q.to, q.limit],
  );
  return rows.map((r) => ({ passId: r.id, orgId: r.org_id }));
}
