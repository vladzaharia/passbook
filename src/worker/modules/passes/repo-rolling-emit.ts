import { first } from '../../platform/db.ts';
import type { RollingSealed } from './rolling-keys.ts';

function bytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return Uint8Array.from(value as number[]);
}

/** The sealed seed row and the static scan code it replaces. Server-side emit only; never put it in a response. */
export async function readRollingForEmit(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<(RollingSealed & { intervalS: number; scanCode: string | null }) | null> {
  const r = await first<{
    kek_version: number;
    iv: unknown;
    wrapped_dek: unknown;
    ciphertext: unknown;
    key_version: number;
    interval_s: number;
    scan_code: string | null;
  }>(
    db,
    `SELECT r.kek_version, r.iv, r.wrapped_dek, r.ciphertext, r.key_version, r.interval_s, p.scan_code
     FROM pass_rolling r JOIN passes p ON p.id = r.pass_id AND p.org_id = r.org_id AND p.mode = r.mode
     WHERE r.pass_id = ? AND r.org_id = ?`,
    [passId, orgId],
  );
  return r
    ? {
        passId,
        orgId,
        envelope: {
          kekVersion: r.kek_version,
          iv: bytes(r.iv),
          wrappedDek: bytes(r.wrapped_dek),
          ciphertext: bytes(r.ciphertext),
        },
        keyVersion: r.key_version,
        intervalS: r.interval_s,
        scanCode: r.scan_code,
      }
    : null;
}
