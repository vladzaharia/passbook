import type { Mode } from '../../../shared/contracts/common.ts';
import { first } from '../../platform/db.ts';

export interface LastRefusal {
  id: string;
  passId: string;
  reason: string;
  at: number;
  /** The scan recorded that an override can lift it; a row from before that read as no. */
  overridable: boolean;
}

/**
 * The kiosk's newest finished scan, when it is a refusal or heads-up inside the window and no
 * later scan or admit has followed it. Anything else reads as no refusal.
 */
export async function lastRefusalOf(
  db: D1Database,
  orgId: string,
  mode: Mode,
  scannerId: string,
  since: number,
): Promise<LastRefusal | null> {
  const row = await first<{
    id: string;
    pass_id: string | null;
    outcome: string | null;
    reason: string | null;
    refusal_overridable: number | null;
    at: number;
    taken: number;
  }>(
    db,
    `SELECT q.id, q.pass_id, q.outcome, q.reason, q.refusal_overridable, q.at,
       EXISTS (SELECT 1 FROM scans o WHERE o.override_of = q.id AND o.outcome = 'ok'
         AND o.state = 'done' AND o.undone_at IS NULL) AS taken
     FROM scans q
     WHERE q.org_id = ? AND q.mode = ? AND q.actor_key = ? AND q.state = 'done' AND q.at >= ?
     ORDER BY q.at DESC, q.id DESC LIMIT 1`,
    [orgId, mode, `s:${scannerId}`, since],
  );
  if (!row || row.taken === 1 || !row.pass_id || !row.reason) return null;
  if (row.outcome !== 'refused' && row.outcome !== 'heads_up') return null;
  return {
    id: row.id,
    passId: row.pass_id,
    reason: row.reason,
    at: row.at,
    overridable: row.refusal_overridable === 1,
  };
}
