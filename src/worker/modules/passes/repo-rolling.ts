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

/**
 * Starts rolling on a pass: the row lands only while the pass is still at `expectedVersion`. The grant
 * supplies org and mode. For the link, create and settings grants to call (BL10, BL14).
 * @public Seam: called by the enable path that BL10 and BL14 add.
 */
export function insertRolling(
  g: Grant,
  p: RollingSeedPlan,
  s: { intervalS: number; expectedVersion: number; now: number },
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
      s.intervalS,
      s.now,
    ],
    { when: [exists('passes', { id: p.passId, version: s.expectedVersion })] },
  );
}

/**
 * The seed rotation that rides with a new scan code: same batch, same version fence as the rotation
 * mark. A pass that does not roll matches no row. Trigger `pass_rolling_seed_resets_marks` clears the marks.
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
      rotated_at: s.now,
    },
    where: { pass_id: p.passId },
    when: [exists('passes', { id: p.passId, version: s.expectedVersion })],
  });
}

/** The sealed seed row, for server-side emit and verify. Never put it in a response. */
export async function readRollingSealed(
  db: D1Database,
  passId: string,
): Promise<{
  passId: string;
  orgId: string;
  mode: string;
  envelope: Envelope;
  keyVersion: number;
  intervalS: number;
} | null> {
  const r = await first<{
    org_id: string;
    mode: string;
    kek_version: number;
    iv: unknown;
    wrapped_dek: unknown;
    ciphertext: unknown;
    key_version: number;
    interval_s: number;
  }>(
    db,
    `SELECT org_id, mode, kek_version, iv, wrapped_dek, ciphertext, key_version, interval_s
     FROM pass_rolling WHERE pass_id = ?`,
    [passId],
  );
  return r
    ? {
        passId,
        orgId: r.org_id,
        mode: r.mode,
        envelope: {
          kekVersion: r.kek_version,
          iv: bytes(r.iv),
          wrappedDek: bytes(r.wrapped_dek),
          ciphertext: bytes(r.ciphertext),
        },
        keyVersion: r.key_version,
        intervalS: r.interval_s,
      }
    : null;
}
