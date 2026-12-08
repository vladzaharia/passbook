import type { Mode } from '../../../shared/contracts/common.ts';
import { all, first } from '../../platform/db.ts';

export interface ResetGuestCandidate {
  passId: string;
  /** The live guest row the run has not moved (made at or before its start, window open), or null when none is left. */
  oldId: string | null;
}

/**
 * Active passes of the org and mode that had a guest code in its window at the run's start: the code is live
 * (not yet moved) or was moved or revoked after the start. Paged by pass id, so a page that stopped midway comes
 * back to the same passes and republishes the ones it had already moved. Deleted and non-active passes are left alone.
 */
const CANDIDATES = `FROM passes p
  WHERE p.org_id = ? AND p.mode = ? AND p.deleted_at IS NULL AND p.status = 'active'
    AND EXISTS (SELECT 1 FROM pass_quad_codes q WHERE q.pass_id = p.id AND q.org_id = p.org_id
      AND q.source = 'guest' AND q.created_at <= ? AND q.expires_at > ?
      AND (q.retired_at IS NULL OR q.retired_at >= ?))`;

export async function countResetGuests(
  db: D1Database,
  orgId: string,
  mode: Mode,
  startedAt: number,
): Promise<number> {
  const row = await first<{ n: number }>(db, `SELECT COUNT(*) AS n ${CANDIDATES}`, [
    orgId,
    mode,
    startedAt,
    startedAt,
    startedAt,
  ]);
  return row?.n ?? 0;
}

/** One page of reset guest candidates after `after`, in pass id order. */
export async function readResetGuestPage(
  db: D1Database,
  orgId: string,
  mode: Mode,
  startedAt: number,
  after: string,
  limit: number,
): Promise<ResetGuestCandidate[]> {
  const rows = await all<{ id: string; old_id: string | null }>(
    db,
    `SELECT p.id, (SELECT q.id FROM pass_quad_codes q WHERE q.pass_id = p.id AND q.org_id = p.org_id
        AND q.source = 'guest' AND q.retired_at IS NULL AND q.created_at <= ? AND q.expires_at > ?) AS old_id
     ${CANDIDATES} AND p.id > ? ORDER BY p.id LIMIT ?`,
    [startedAt, startedAt, orgId, mode, startedAt, startedAt, startedAt, after, limit],
  );
  return rows.map((r) => ({ passId: r.id, oldId: r.old_id }));
}
