import { all, batch, stmt } from '../../platform/db.ts';
import type { RollingSeedPlan } from './rolling-keys.ts';

export interface ReseedRow {
  passId: string;
  orgId: string;
  handleRef: string;
  mode: string;
}

/** A page of seeds still on master `version` (an org's, or all), after `after` by pass id. */
export async function rowsOnMaster(
  db: D1Database,
  version: number,
  orgId: string | undefined,
  after: string,
  limit: number,
): Promise<ReseedRow[]> {
  const rows = await all<{ pass_id: string; org_id: string; mode: string; handle_ref: string }>(
    db,
    `SELECT pass_id, org_id, mode, handle_ref FROM pass_rolling
     WHERE key_version = ? AND pass_id > ? ${orgId ? 'AND org_id = ?' : ''}
     ORDER BY pass_id LIMIT ?`,
    orgId ? [version, after, orgId, limit] : [version, after, limit],
  );
  return rows.map((r) => ({
    passId: r.pass_id,
    orgId: r.org_id,
    mode: r.mode,
    handleRef: r.handle_ref,
  }));
}

/** How many seeds are still on master `version`. */
export async function countOnMaster(db: D1Database, version: number): Promise<number> {
  const rows = await all<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM pass_rolling WHERE key_version = ?',
    [version],
  );
  return rows[0]?.n ?? 0;
}

/**
 * Swaps in a fresh seed under the new master: a platform job with no tenant principal (like keys.reseal), a
 * compare-and-set on the handle it read, so a scan code rotation that won the race is left alone. The changed
 * handle_ref clears the marks (trigger `pass_rolling_seed_resets_marks`). In the same batch, and only if the swap
 * applied: `passes.version` moves, the pass's Apple devices list it again and the refresh job pushes it in its
 * next run (`pass_rolling_state` is Apple-only: Google computes its code on the phone). Returns whether it applied.
 */
export async function reseedRolling(
  db: D1Database,
  p: RollingSeedPlan,
  s: { orgId: string; mode: string; oldHandleRef: string; oldVersion: number; now: number },
): Promise<boolean> {
  const swapped = 'EXISTS (SELECT 1 FROM pass_rolling WHERE pass_id = ? AND handle_ref = ?)';
  const [r] = await batch(db, [
    stmt(
      db,
      `UPDATE pass_rolling SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?, key_version = ?,
         handle_ref = ?, quad_loc_ref = ?, quad_loc_version = ?, rotated_at = ?
       WHERE pass_id = ? AND org_id = ? AND mode = ? AND handle_ref = ? AND key_version = ?`,
      [
        p.envelope.kekVersion,
        p.envelope.iv,
        p.envelope.wrappedDek,
        p.envelope.ciphertext,
        p.keyVersion,
        p.handleRef,
        p.quadLocRef,
        p.quadLocVersion,
        s.now,
        p.passId,
        s.orgId,
        s.mode,
        s.oldHandleRef,
        s.oldVersion,
      ],
    ),
    stmt(db, `UPDATE passes SET version = version + 1 WHERE id = ? AND ${swapped}`, [
      p.passId,
      p.passId,
      p.handleRef,
    ]),
    stmt(db, `UPDATE registrations SET seen_step = -1 WHERE pass_id = ? AND ${swapped}`, [
      p.passId,
      p.passId,
      p.handleRef,
    ]),
    stmt(
      db,
      `UPDATE pass_rolling_state SET next_push_at = 0 WHERE pass_id = ? AND channel = 'A' AND ${swapped}`,
      [p.passId, p.passId, p.handleRef],
    ),
  ]);
  return (r?.meta.changes ?? 0) > 0;
}
