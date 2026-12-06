import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { exists } from '../../platform/authority-cond.ts';
import type { Envelope } from '../../platform/crypto.ts';
import { first } from '../../platform/db.ts';
import type { RollingSeedPlan } from './rolling-keys.ts';

function bytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return Uint8Array.from(value as number[]);
}

/** A pinned version when the caller read one; else the pass must exist and be active (a move carries the seed through any publish). */
export const passFence = (id: string, version?: number) =>
  version === undefined ? { id, status: 'active' } : { id, version };

/**
 * Starts rolling on a pass: the row lands only while the pass is still at `expectedVersion`. The grant
 * supplies org and mode. For the link, create and settings grants to call (BL10, BL14).
 * @public Seam: called by the enable path that BL10 and BL14 add.
 */
export function insertRolling(
  g: Grant,
  p: RollingSeedPlan,
  s: { intervalS: number; expectedVersion?: number; now: number },
): GrantedStatement {
  return g.insertSelect(
    'pass_rolling',
    [
      'pass_id',
      'kek_version',
      'iv',
      'wrapped_dek',
      'ciphertext',
      'key_version',
      'handle_ref',
      'quad_loc_ref',
      'quad_loc_version',
      'interval_s',
      'created_at',
    ],
    [
      p.passId,
      p.envelope.kekVersion,
      p.envelope.iv,
      p.envelope.wrappedDek,
      p.envelope.ciphertext,
      p.keyVersion,
      p.handleRef,
      p.quadLocRef,
      p.quadLocVersion,
      s.intervalS,
      s.now,
    ],
    { when: [exists('passes', passFence(p.passId, s.expectedVersion))] },
  );
}

/**
 * The seed rotation that rides with a new scan code: same batch, same version fence as the rotation
 * mark. A pass that does not roll matches no row. Trigger `pass_rolling_seed_resets_marks` clears the marks (handle_ref changes).
 */
export function rotateRollingSeed(
  g: Grant,
  p: RollingSeedPlan,
  s: { expectedVersion: number; now: number },
): GrantedStatement {
  return g.update('pass_rolling', {
    set: {
      kek_version: p.envelope.kekVersion,
      iv: p.envelope.iv,
      wrapped_dek: p.envelope.wrappedDek,
      ciphertext: p.envelope.ciphertext,
      key_version: p.keyVersion,
      handle_ref: p.handleRef,
      quad_loc_ref: p.quadLocRef,
      quad_loc_version: p.quadLocVersion,
      rotated_at: s.now,
    },
    where: { pass_id: p.passId },
    when: [exists('passes', { id: p.passId, version: s.expectedVersion })],
  });
}

/** The read behind `hasRolling`, for a caller that batches it with its own reads. */
export const rollingStmt = (db: D1Database, orgId: string, passId: string) =>
  db
    .prepare('SELECT 1 AS n FROM pass_rolling WHERE pass_id = ? AND org_id = ?')
    .bind(passId, orgId);

/** Whether the pass rolls: it has a seed row. */
export async function hasRolling(db: D1Database, orgId: string, passId: string): Promise<boolean> {
  return (
    (await first<{ n: number }>(
      db,
      'SELECT 1 AS n FROM pass_rolling WHERE pass_id = ? AND org_id = ?',
      [passId, orgId],
    )) !== null
  );
}

/** The sealed seed row, for server-side emit and verify. Never put it in a response. Scoped to org and mode. */
export async function readRollingSealed(
  db: D1Database,
  orgId: string,
  mode: string,
  passId: string,
): Promise<{
  passId: string;
  orgId: string;
  mode: string;
  envelope: Envelope;
  keyVersion: number;
  intervalS: number;
  quadLocRef: string | null;
} | null> {
  const r = await first<{
    kek_version: number;
    iv: unknown;
    wrapped_dek: unknown;
    ciphertext: unknown;
    key_version: number;
    interval_s: number;
    quad_loc_ref: string | null;
  }>(
    db,
    `SELECT kek_version, iv, wrapped_dek, ciphertext, key_version, interval_s, quad_loc_ref
     FROM pass_rolling WHERE pass_id = ? AND org_id = ? AND mode = ?`,
    [passId, orgId, mode],
  );
  return r
    ? {
        passId,
        orgId,
        mode,
        envelope: {
          kekVersion: r.kek_version,
          iv: bytes(r.iv),
          wrappedDek: bytes(r.wrapped_dek),
          ciphertext: bytes(r.ciphertext),
        },
        keyVersion: r.key_version,
        intervalS: r.interval_s,
        quadLocRef: r.quad_loc_ref,
      }
    : null;
}
