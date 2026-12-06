import type { Mode } from '../../../shared/contracts/common.ts';
import { all } from '../../platform/db.ts';

/** Passes in scope with a live pass-source row. Guest codes are source 'guest' rows, so they never match; rolling passes and passes that carry a guest code are left out, whatever rows they hold. */
export async function liveRows(
  db: D1Database,
  orgId: string,
  mode: Mode,
  passIds: readonly string[],
): Promise<Map<string, { gen: number; salt: number; keyVersion: number }>> {
  if (passIds.length === 0) return new Map();
  const rows = await all<{ pass_id: string; gen: number; salt: number; key_version: number }>(
    db,
    `SELECT q.pass_id, q.gen, q.salt, q.key_version FROM pass_quad_codes q
     WHERE q.org_id = ? AND q.mode = ? AND q.source = 'pass' AND q.retired_at IS NULL
       AND q.pass_id IN (SELECT value FROM json_each(?))
       AND NOT EXISTS (SELECT 1 FROM pass_rolling r WHERE r.pass_id = q.pass_id)
       AND NOT EXISTS (SELECT 1 FROM pass_quad_codes g WHERE g.pass_id = q.pass_id AND g.source = 'guest')`,
    [orgId, mode, JSON.stringify(passIds)],
  );
  return new Map(
    rows.map((r) => [r.pass_id, { gen: r.gen, salt: r.salt, keyVersion: r.key_version }]),
  );
}
