import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';

/**
 * The sealed rows of the passes whose typed locator has one of `refs`, in the device's org and mode, with the typed
 * mark. Live passes only. One more than the 16 that may be tried, so a crowded locator shows.
 */
export const QUAD_LOC_MAX = 16;

export const byQuadLocStmt = (
  db: D1Database,
  orgId: string,
  mode: string,
  refs: readonly string[],
): D1PreparedStatement =>
  db
    .prepare(
      `SELECT r.pass_id, r.handle_ref, r.kek_version, r.iv, r.wrapped_dek, r.ciphertext, r.key_version, r.interval_s, m.step AS mark
       FROM pass_rolling r
       JOIN passes p ON p.id = r.pass_id AND p.org_id = r.org_id AND p.mode = r.mode
       LEFT JOIN pass_rolling_quad_marks m ON m.pass_id = r.pass_id
       WHERE r.org_id = ? AND r.mode = ? AND r.quad_loc_ref IN (${refs.map(() => '?').join(', ')})
         AND p.status = 'active' AND p.deleted_at IS NULL AND p.removed_at IS NULL
       LIMIT ${QUAD_LOC_MAX + 1}`,
    )
    .bind(orgId, mode, ...refs);

/** Raises the typed mark to `step` in one conditional statement; it needs `rollingSeedCheck` in the grant. */
export function raiseQuadMark(
  g: Grant,
  passId: string,
  step: number,
  now: number,
): GrantedStatement {
  return g.insertJoined('pass_rolling_quad_marks', {
    parents: { pass_id: passId },
    columns: ['step', 'updated_at'],
    values: [step, now],
    raise: { key: [], update: ['step', 'updated_at'], raise: 'step' },
  });
}

/** A typed use needs a step above the mark: refuses the batch if the mark reached `step` since the read. */
export const quadStepCheck = (passId: string, step: number): Check => ({
  reason: 'stale',
  ok: (b) =>
    `NOT EXISTS (SELECT 1 FROM pass_rolling_quad_marks qm WHERE qm.pass_id = ${b.bind(passId)} AND qm.step >= ${b.bind(step)})`,
});
