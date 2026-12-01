import type { NativePlatform } from '../../../shared/contracts/auth-native.ts';
import { first, run } from '../../platform/db.ts';

type Db = D1Database;

export interface NativeFlowInput {
  id: string;
  challenge: string;
  state: string;
  bindHash: string;
  platform: NativePlatform;
  next: string | null;
  stepUp: boolean;
  provider: string;
  amr: string;
  now: number;
  expiresAt: number;
}

export async function insertNativeFlow(db: Db, flow: NativeFlowInput): Promise<void> {
  await run(
    db,
    `INSERT INTO auth_native_flows
       (id, challenge, state, bind_hash, platform, next, step_up, provider, amr, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      flow.id,
      flow.challenge,
      flow.state,
      flow.bindHash,
      flow.platform,
      flow.next,
      flow.stepUp ? 1 : 0,
      flow.provider,
      flow.amr,
      flow.now,
      flow.expiresAt,
    ],
  );
}

export interface SealedClaims {
  kekVersion: number;
  iv: Uint8Array;
  wrappedDek: Uint8Array;
  ciphertext: Uint8Array;
}

/**
 * Stores the sealed claims and the code's hash on a flow that has none yet. One conditional
 * statement: a second callback for the same flow changes nothing. Returns the app's state, or
 * null when the flow is gone, expired or already finished.
 */
export async function sealNativeFlow(
  db: Db,
  input: { id: string; codeHash: string; codeExpiresAt: number; sealed: SealedClaims; now: number },
): Promise<{ state: string } | null> {
  return first<{ state: string }>(
    db,
    `UPDATE auth_native_flows
        SET code_hash = ?, code_expires_at = ?, kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ?
      WHERE id = ? AND code_hash IS NULL AND expires_at > ?
      RETURNING state`,
    [
      input.codeHash,
      input.codeExpiresAt,
      input.sealed.kekVersion,
      input.sealed.iv,
      input.sealed.wrappedDek,
      input.sealed.ciphertext,
      input.id,
      input.now,
    ],
  );
}

export interface NativeCodeRow {
  id: string;
  challenge: string;
  bind_hash: string;
  next: string | null;
  step_up: number;
  provider: string;
  amr: string;
  kek_version: number;
  iv: ArrayBuffer | number[];
  wrapped_dek: ArrayBuffer | number[];
  ciphertext: ArrayBuffer | number[];
}

/**
 * Single use: the row is gone once returned, so a second exchange, a parallel one and one with a
 * wrong verifier all find nothing. Matches the code's hash, both expiries and the platform.
 */
export const consumeNativeCode = (
  db: Db,
  input: { codeHash: string; platform: NativePlatform; now: number },
) =>
  first<NativeCodeRow>(
    db,
    `DELETE FROM auth_native_flows
      WHERE code_hash = ? AND code_expires_at > ? AND expires_at > ? AND platform = ?
      RETURNING id, challenge, bind_hash, next, step_up, provider, amr, kek_version, iv, wrapped_dek, ciphertext`,
    [input.codeHash, input.now, input.now, input.platform],
  );
