import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { exists, type GrantCond } from '../../platform/authority-cond.ts';
import type { Envelope } from '../../platform/crypto.ts';
import { first } from '../../platform/db.ts';
import type { ScanCodeSeal } from './scan-code-seal.ts';

const bytes = (value: unknown): Uint8Array =>
  value instanceof Uint8Array
    ? value
    : value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : Uint8Array.from(value as number[]);

const COLUMNS = ['pass_id', 'kek_version', 'iv', 'wrapped_dek', 'ciphertext'];
const values = (passId: string, s: ScanCodeSeal) => [
  passId,
  s.envelope.kekVersion,
  s.envelope.iv,
  s.envelope.wrappedDek,
  s.envelope.ciphertext,
];

/** A write's guard: the pass row still carries this digest (at `version`, when given). */
export const passCarriesDigest = (passId: string, digest: string, version?: number): GrantCond =>
  exists('passes', {
    id: passId,
    scan_code: digest,
    ...(version === undefined ? {} : { version }),
  });

/** A new pass's seal: lands only while the pass row carries the digest. The grant supplies org and mode. */
export function insertScanCodeSeal(
  g: Grant,
  passId: string,
  digest: string,
  seal: ScanCodeSeal,
): GrantedStatement {
  return g.insertSelect('pass_scan_code_seals', COLUMNS, values(passId, seal), {
    when: [exists('passes', { id: passId, scan_code: digest })],
  });
}

/**
 * A new code's seal, written after the pass update in the same batch: replaces the old one, only while
 * the pass row carries that code's digest at `version` (the version the update left).
 */
export function upsertScanCodeSeal(
  g: Grant,
  passId: string,
  digest: string,
  version: number,
  seal: ScanCodeSeal,
): GrantedStatement {
  return g.upsert('pass_scan_code_seals', COLUMNS, values(passId, seal), {
    update: ['kek_version', 'iv', 'wrapped_dek', 'ciphertext'],
    when: [exists('passes', { id: passId, scan_code: digest, version })],
  });
}

/** The read statement for a pass's seal, scoped to its org (batchable). */
export function scanCodeSealReadStmt(db: D1Database, orgId: string, passId: string) {
  return db
    .prepare(
      `SELECT kek_version, iv, wrapped_dek, ciphertext FROM pass_scan_code_seals
       WHERE pass_id = ? AND org_id = ?`,
    )
    .bind(passId, orgId);
}

interface SealRowRaw {
  kek_version: number;
  iv: unknown;
  wrapped_dek: unknown;
  ciphertext: unknown;
}

export function sealOfRow(r: SealRowRaw | null | undefined): ScanCodeSeal | null {
  if (!r) return null;
  const envelope: Envelope = {
    kekVersion: r.kek_version,
    iv: bytes(r.iv),
    wrappedDek: bytes(r.wrapped_dek),
    ciphertext: bytes(r.ciphertext),
  };
  return { envelope };
}

export async function readScanCodeSeal(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<ScanCodeSeal | null> {
  return sealOfRow(
    await first<SealRowRaw>(
      db,
      `SELECT kek_version, iv, wrapped_dek, ciphertext FROM pass_scan_code_seals
       WHERE pass_id = ? AND org_id = ?`,
      [passId, orgId],
    ),
  );
}
