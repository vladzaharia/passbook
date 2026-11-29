import { run } from '../../platform/db.ts';

/** Platform pass: rows with no org, or an org that ages by `retention_epochs`, are not its. Returns rows deleted. */
export async function deleteAuditBefore(
  db: D1Database,
  epochKey: string,
  cutoff: number,
  limit: number,
): Promise<number> {
  const { changes } = await run(
    db,
    `DELETE FROM audit_log WHERE id IN (SELECT id FROM audit_log WHERE at < ?
       AND (org_id IS NULL OR NOT EXISTS (SELECT 1 FROM retention_epochs e WHERE e.org_id = audit_log.org_id AND e.key = ?))
       ORDER BY at LIMIT ?)`,
    [cutoff, epochKey, limit],
  );
  return changes;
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
       ORDER BY at LIMIT ?)`,
    [orgId, window.from, Math.min(cutoff, window.to ?? cutoff), limit],
  );
  return changes;
}
