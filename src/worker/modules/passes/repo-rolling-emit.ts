import { first } from '../../platform/db.ts';
import { sealOfRow } from './repo-scan-code-seal.ts';
import type { RollingSealed } from './rolling-keys.ts';
import type { ScanCodeSeal } from './scan-code-seal.ts';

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
): Promise<
  | (RollingSealed & {
      intervalS: number;
      scanCode: string | null;
      scanCodeSeal: ScanCodeSeal | null;
    })
  | null
> {
  const r = await first<{
    kek_version: number;
    iv: unknown;
    wrapped_dek: unknown;
    ciphertext: unknown;
    key_version: number;
    interval_s: number;
    scan_code: string | null;
    s_kek_version: number | null;
    s_iv: unknown;
    s_wrapped_dek: unknown;
    s_ciphertext: unknown;
  }>(
    db,
    `SELECT r.kek_version, r.iv, r.wrapped_dek, r.ciphertext, r.key_version, r.interval_s, p.scan_code,
       s.kek_version AS s_kek_version, s.iv AS s_iv, s.wrapped_dek AS s_wrapped_dek, s.ciphertext AS s_ciphertext
     FROM pass_rolling r JOIN passes p ON p.id = r.pass_id AND p.org_id = r.org_id AND p.mode = r.mode
     LEFT JOIN pass_scan_code_seals s ON s.pass_id = p.id AND s.org_id = p.org_id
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
        scanCodeSeal:
          r.s_kek_version === null
            ? null
            : sealOfRow({
                kek_version: r.s_kek_version,
                iv: r.s_iv,
                wrapped_dek: r.s_wrapped_dek,
                ciphertext: r.s_ciphertext,
              }),
      }
    : null;
}
