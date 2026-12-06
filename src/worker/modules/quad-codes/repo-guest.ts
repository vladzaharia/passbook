import type { Mode } from '../../../shared/contracts/common.ts';
import { batch, first, run, stmt } from '../../platform/db.ts';
import { type QuadPlan, type QuadRow, type QuadRowRaw, toRow } from './repo.ts';

export interface GuestRow extends QuadRow {
  mode: Mode;
}

/** The live guest row of a pass, with the mode its code is keyed under, or null. */
export async function liveGuestRow(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<GuestRow | null> {
  const row = await first<QuadRowRaw & { mode: Mode }>(
    db,
    `SELECT id, mode, gen, salt, key_version, expires_at FROM pass_quad_codes
     WHERE org_id = ? AND pass_id = ? AND source = 'guest' AND retired_at IS NULL`,
    [orgId, passId],
  );
  return row ? { ...toRow(row), mode: row.mode } : null;
}

/**
 * A rotation of a guest code: the live row goes and the planned one takes its place, in one batch. The new
 * row lands only while the old one is the row this call retired, so a rotate that lost the race changes nothing
 * (the live-row index refuses it).
 */
export async function swapGuestRow(
  db: D1Database,
  oldId: string | null,
  plan: QuadPlan,
  now: number,
): Promise<void> {
  const statements = [
    ...(oldId
      ? [
          stmt(
            db,
            'UPDATE pass_quad_codes SET retired_at = ? WHERE id = ? AND retired_at IS NULL',
            [now, oldId],
          ),
        ]
      : []),
    stmt(
      db,
      `INSERT INTO pass_quad_codes
         (id, org_id, mode, source, pass_id, print_id, quad_ref, gen, salt, key_version, expires_at, created_at)
       VALUES (?, ?, ?, 'guest', ?, NULL, ?, ?, ?, ?, ?, ?)`,
      [
        plan.id,
        plan.orgId,
        plan.mode,
        plan.passId,
        plan.ref,
        plan.gen,
        plan.salt,
        plan.keyVersion,
        plan.expiresAt,
        now,
      ],
    ),
  ];
  await batch(db, statements);
}

/** Moves a pass's live guest row to a new end of window. */
export const setGuestExpiry = (db: D1Database, orgId: string, passId: string, expiresAt: number) =>
  run(
    db,
    `UPDATE pass_quad_codes SET expires_at = ?
     WHERE org_id = ? AND pass_id = ? AND source = 'guest' AND retired_at IS NULL`,
    [expiresAt, orgId, passId],
  );

/** Retires up to `limit` guest rows whose window has ended; the reference stays reserved. */
export async function retireExpiredGuestRows(
  db: D1Database,
  now: number,
  limit: number,
): Promise<number> {
  const result = await run(
    db,
    `UPDATE pass_quad_codes SET retired_at = ? WHERE id IN
       (SELECT id FROM pass_quad_codes
         WHERE source = 'guest' AND retired_at IS NULL AND expires_at <= ? LIMIT ?)`,
    [now, now, limit],
  );
  return result.changes;
}

/** The pass a typed guest code opens: live, unexpired, source guest. Anything else is null, indistinguishably. */
export async function livePassOfGuestRefs(
  db: D1Database,
  orgId: string,
  mode: Mode,
  refs: string[],
  now: number,
): Promise<string | null> {
  if (refs.length === 0) return null;
  const marks = refs.map(() => '?').join(', ');
  const row = await first<{ pass_id: string }>(
    db,
    `SELECT pass_id FROM pass_quad_codes
     WHERE org_id = ? AND mode = ? AND quad_ref IN (${marks})
       AND source = 'guest' AND retired_at IS NULL AND expires_at > ?`,
    [orgId, mode, ...refs, now],
  );
  return row?.pass_id ?? null;
}
