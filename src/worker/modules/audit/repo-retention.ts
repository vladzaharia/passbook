import { run } from '../../platform/db.ts';

/** An org under an active legal hold keeps its audit rows; checked in the delete itself, so a hold placed mid-sweep counts. */
const notHeld = (org: string): string =>
  `NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = ${org} AND h.released_at IS NULL)`;

/** Rows with no org: indexed by `audit_org` (org_id, at), so a tick reads only what it removes. */
export const PLATFORM_AUDIT_SQL = `DELETE FROM audit_log WHERE id IN (SELECT id FROM audit_log
  WHERE org_id IS NULL AND at < ? LIMIT ?)`;

/** Rows of orgs that age by the platform setting: orgs with no epoch, picked by org so old rows of epoch orgs are never read. */
export const NO_EPOCH_AUDIT_SQL = `DELETE FROM audit_log WHERE id IN (SELECT a.id FROM orgs o
  CROSS JOIN audit_log a INDEXED BY audit_org ON a.org_id = o.id
  WHERE NOT EXISTS (SELECT 1 FROM retention_epochs e WHERE e.org_id = o.id AND e.key = ?)
    AND ${notHeld('o.id')} AND a.at < ? LIMIT ?)`;

/** Platform pass over rows with no org. Returns rows deleted. */
export async function deleteAuditNoOrg(
  db: D1Database,
  cutoff: number,
  limit: number,
): Promise<number> {
  return (await run(db, PLATFORM_AUDIT_SQL, [cutoff, limit])).changes;
}

/** Platform pass over orgs without epochs. Returns rows deleted. */
export async function deleteAuditNoEpoch(
  db: D1Database,
  epochKey: string,
  cutoff: number,
  limit: number,
): Promise<number> {
  return (await run(db, NO_EPOCH_AUDIT_SQL, [epochKey, cutoff, limit])).changes;
}

/** One org's rows created in `[from, to)` (`to` null is open) and older than the cutoff. Returns rows deleted. */
export async function deleteAuditWindow(
  db: D1Database,
  orgId: string,
  window: { from: number; to: number | null },
  cutoff: number,
  limit: number,
): Promise<number> {
  const { changes } = await run(
    db,
    `DELETE FROM audit_log WHERE id IN (SELECT id FROM audit_log WHERE org_id = ? AND at >= ? AND at < ?
       AND ${notHeld('audit_log.org_id')} ORDER BY at LIMIT ?)`,
    [orgId, window.from, Math.min(cutoff, window.to ?? cutoff), limit],
  );
  return changes;
}
