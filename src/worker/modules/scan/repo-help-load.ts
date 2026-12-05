import type { Mode } from '../../../shared/contracts/common.ts';
import { first } from '../../platform/db.ts';

/** Reads for the raise limits (D17) and the approver cap (D16). */
export async function helpLoad(
  db: D1Database,
  at: { orgId: string; mode: Mode; sessionId: string; scannerId: string; now: number },
): Promise<{
  recent: number;
  recentAdmit: number;
  open: number;
  sessionOpen: number;
  lastCancelAt: number | null;
}> {
  const row = await first<{
    recent: number;
    recent_admit: number;
    open: number;
    session_open: number;
    last_cancel: number | null;
  }>(
    db,
    `SELECT
       (SELECT COUNT(*) FROM scan_help_requests WHERE org_id=?1 AND mode=?2 AND requester_scanner_id=?4 AND raised_at>?5) AS recent,
       (SELECT COUNT(*) FROM scan_help_requests WHERE org_id=?1 AND mode=?2 AND requester_scanner_id=?4 AND topic='kiosk_admit' AND raised_at>?5) AS recent_admit,
       (SELECT COUNT(*) FROM scan_help_requests WHERE org_id=?1 AND mode=?2 AND requester_scanner_id=?4 AND state IN ('open','claimed')) AS open,
       (SELECT COUNT(*) FROM scan_help_requests WHERE org_id=?1 AND mode=?2 AND session_id=?3 AND state IN ('open','claimed')) AS session_open,
       (SELECT MAX(MAX(COALESCE(decided_at,0), COALESCE(withdrawn_at,0))) FROM scan_help_requests WHERE org_id=?1 AND mode=?2 AND requester_scanner_id=?4 AND state='cancelled') AS last_cancel`,
    [at.orgId, at.mode, at.sessionId, at.scannerId, at.now - 10 * 60_000],
  );
  return {
    recent: row?.recent ?? 0,
    recentAdmit: row?.recent_admit ?? 0,
    open: row?.open ?? 0,
    sessionOpen: row?.session_open ?? 0,
    lastCancelAt: row?.last_cancel ?? null,
  };
}
