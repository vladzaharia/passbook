import type { Mode } from '../../../shared/contracts/common.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { exists, notExists } from '../../platform/authority-cond.ts';
import { gt, inList, lte, orNull } from '../../platform/authority-expr.ts';
import { all, first } from '../../platform/db.ts';
import { passCarriesDigest } from '../passes/repo-scan-code-seal.ts';
import {
  insertQuadRow,
  type QuadPlan,
  type QuadRow,
  type QuadRowRaw,
  retireQuadRows,
  toRow,
} from './repo.ts';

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

/** Retires the guest row `oldId` while it is live and inside its window (and, with `from`, while that window is still the one the caller read). */
const retireOldGuest = (g: Grant, oldId: string, now: number, from?: number | null) =>
  g.update('pass_quad_codes', {
    set: { retired_at: now },
    where: { id: oldId, retired_at: null, ...(from === undefined ? {} : { expires_at: from }) },
    when: [exists('pass_quad_codes', { id: oldId, expires_at: orNull(gt(now)) })],
  });

/** Inserts the planned guest row; with `oldId` only once that row is retired and no other guest row of the pass is live. */
const insertNewGuest = (g: Grant, oldId: string | null, plan: QuadPlan, now: number) =>
  insertQuadRow(
    g,
    plan,
    now,
    undefined,
    oldId
      ? [
          exists('pass_quad_codes', { id: oldId, retired_at: now }),
          notExists('pass_quad_codes', { pass_id: plan.passId, source: 'guest', retired_at: null }),
        ]
      : [],
  );

/**
 * A rotation of a guest code: the live row goes and the planned one takes its place, in the grant's one batch.
 * With `oldId` the new row lands only while that row is retired and no other guest row of the pass is live, and the retire only while
 * the row is still live and inside its window: a row revoked, expired or rotated meanwhile is never revived
 * and the call changes nothing.
 */
export function swapGuestRow(g: Grant, oldId: string | null, plan: QuadPlan, now: number): void {
  if (oldId) retireOldGuest(g, oldId, now);
  // A guest pass has no static code: its live one goes with the guest row's arrival.
  retireQuadRows(g, plan.passId, 'pass', now);
  insertNewGuest(g, oldId, plan, now);
}

/**
 * The same swap for a bulk job, guarded by the row's id and its end of window as read (`from`) and not by the pass,
 * so a write to the pass meanwhile does not stop it; a stale static row of the pass is left as it is. The first
 * statement's change count says whether the row moved.
 */
export function replaceGuestRow(
  g: Grant,
  oldId: string,
  plan: QuadPlan,
  now: number,
  from: number | null,
): void {
  retireOldGuest(g, oldId, now, from);
  insertNewGuest(g, oldId, plan, now);
}

/**
 * A transfer's new code takes the pass's guest code with it: the live guest row goes and the planned one
 * (the next generation) takes its place, or none does (`plan` null: no code was free, the guest code is
 * revoked). In the batch of the pass update; both land only while the pass carries this digest at `version`.
 * With `from` (the end of window the caller read) the batch fails when the row's window moved meanwhile.
 */
export function rotateGuestRow(
  g: Grant,
  passId: string,
  plan: QuadPlan | null,
  digest: string,
  version: number,
  now: number,
  from?: number | null,
): void {
  g.update('pass_quad_codes', {
    set: { retired_at: now },
    where: {
      pass_id: passId,
      source: 'guest',
      retired_at: null,
      ...(from === undefined ? {} : { expires_at: from }),
    },
    ...(from === undefined ? {} : { require: 'one' as const }),
    when: [passCarriesDigest(passId, digest, version)],
  });
  if (plan) insertQuadRow(g, plan, now, digest);
}

/**
 * Revokes one live guest row (the reference stays reserved).
 * @public Seam: called by the bulk reset of an org's codes.
 */
export const retireGuestRow = (g: Grant, id: string, now: number): GrantedStatement =>
  g.update('pass_quad_codes', {
    set: { retired_at: now },
    where: { id, source: 'guest', retired_at: null },
  });

/** Moves a pass's live guest row from the end of window the caller read (`from`) to a new one; a row that moved meanwhile stays. */
export const setGuestExpiry = (
  g: Grant,
  passId: string,
  expiresAt: number,
  from: number | null,
): GrantedStatement =>
  g.update('pass_quad_codes', {
    set: { expires_at: expiresAt },
    where: { pass_id: passId, source: 'guest', retired_at: null, expires_at: from },
  });

export interface ExpiredGuestRow {
  id: string;
  orgId: string;
  mode: Mode;
}

/** Up to `limit` live guest rows whose window has ended, by id after `after`. */
export async function expiredGuestRows(
  db: D1Database,
  now: number,
  limit: number,
  after = '',
): Promise<ExpiredGuestRow[]> {
  const rows = await all<{ id: string; org_id: string; mode: Mode }>(
    db,
    `SELECT id, org_id, mode FROM pass_quad_codes
     WHERE source = 'guest' AND retired_at IS NULL AND expires_at <= ? AND id > ?
     ORDER BY id LIMIT ?`,
    [now, after, limit],
  );
  return rows.map((r) => ({ id: r.id, orgId: r.org_id, mode: r.mode }));
}

/** Retires these guest rows (all of one org and mode, at most 20) if still past their end; the reference stays reserved. */
export const retireGuestRows = (g: Grant, ids: string[], now: number): GrantedStatement =>
  g.update('pass_quad_codes', {
    set: { retired_at: now },
    where: { id: inList(ids), source: 'guest', retired_at: null, expires_at: lte(now) },
  });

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
