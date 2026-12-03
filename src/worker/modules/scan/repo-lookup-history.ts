import type { Mode } from '../../../shared/contracts/common.ts';
import type { SqlValue } from '../../platform/db.ts';
import { type PassLineage, passLineagePredicate } from './repo-history-lineage.ts';
import { scopedHistoryPageStmt } from './repo-history-scoped-page.ts';
import { HISTORICAL_SCOPE_SQL } from './repo-scan-history.ts';
import type { ScanPredicate } from './scan-predicate.ts';

/** A last scan whose signed event holds and whose pass was current when it was read. */
export interface LookupHistoryProof {
  readonly scan: { id: string; passId: string; templateId: string | null; at: number };
  readonly lineage: PassLineage;
}

/** The named scans of one tenant that the ledger scope admits, with their events and pass state. */
export function lookupHistoryPageStmt(
  db: D1Database,
  scope: { orgId: string; mode: Mode },
  ids: readonly string[] | { sql: string; params: readonly SqlValue[] },
  now: number,
): D1PreparedStatement {
  // A subquery names at most one search page (50 scans): the read that finds the page also reads these.
  const list = Array.isArray(ids)
    ? { sql: ids.map(() => '?').join(','), params: ids, limit: ids.length }
    : { ...(ids as { sql: string; params: readonly SqlValue[] }), limit: 50 };
  return scopedHistoryPageStmt(
    db,
    {
      sql: `s.org_id = ? AND s.mode = ? AND s.id IN (${list.sql})
        AND ${HISTORICAL_SCOPE_SQL}`,
      params: [scope.orgId, scope.mode, ...list.params],
      limit: list.limit,
    },
    now,
  );
}

/** The scan is still the pass's, and the pass is still the one the scan was read for. */
export function lookupHistoryPredicate(history: LookupHistoryProof): ScanPredicate {
  const lineage = passLineagePredicate(history.lineage);
  return {
    sql: `(${lineage.sql}) AND EXISTS (SELECT 1 FROM scans s WHERE s.id = ?
      AND s.pass_id = ? AND s.org_id = ? AND s.mode = ? AND s.state = 'done')`,
    params: [
      ...lineage.params,
      history.scan.id,
      history.lineage.passId,
      history.lineage.orgId,
      history.lineage.mode,
    ],
  };
}

/** The last scan ids of a search page, as a subquery for the history statement. */
export const historyPageScans = (page: { sql: string; params: readonly SqlValue[] }) => ({
  sql: `SELECT page.last_scan_id FROM (${page.sql}) page WHERE page.last_scan_id IS NOT NULL`,
  params: page.params,
});
