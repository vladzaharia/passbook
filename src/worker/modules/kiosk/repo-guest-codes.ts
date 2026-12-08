import type { Mode } from '../../../shared/contracts/common.ts';
import { first, run } from '../../platform/db.ts';

interface Reservation {
  orgId: string;
  mode: Mode;
  digest: string;
  passId: string;
  expiresAt: number;
  now: number;
}

/** A unique violation on the digest means the code is taken: nothing changed, and the caller draws another. */
export const insertGuestCode = (db: D1Database, r: Reservation) =>
  run(
    db,
    `INSERT INTO pass_guest_codes (org_id, mode, code_digest, pass_id, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [r.orgId, r.mode, r.digest, r.passId, r.expiresAt, r.now],
  );

export const guestCodeTaken = async (db: D1Database, orgId: string, mode: Mode, digest: string) =>
  (await first(
    db,
    'SELECT 1 AS taken FROM pass_guest_codes WHERE org_id = ? AND mode = ? AND code_digest = ?',
    [orgId, mode, digest],
  )) !== null;

export const setGuestCodeExpiry = (
  db: D1Database,
  pass: { id: string; orgId: string; mode: Mode },
  expiresAt: number,
) =>
  run(
    db,
    'UPDATE pass_guest_codes SET expires_at = ? WHERE pass_id = ? AND org_id = ? AND mode = ?',
    [expiresAt, pass.id, pass.orgId, pass.mode],
  );

/** Puts a row back that a racing rotate cleared. */
export const insertGuestCodeIfMissing = (db: D1Database, r: Reservation) =>
  run(
    db,
    `INSERT OR IGNORE INTO pass_guest_codes (org_id, mode, code_digest, pass_id, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [r.orgId, r.mode, r.digest, r.passId, r.expiresAt, r.now],
  );

export const deleteGuestCode = (db: D1Database, orgId: string, mode: Mode, digest: string) =>
  run(db, 'DELETE FROM pass_guest_codes WHERE org_id = ? AND mode = ? AND code_digest = ?', [
    orgId,
    mode,
    digest,
  ]);

/** Every other code of the pass, once its new one is live. */
export const deleteOtherGuestCodes = (
  db: D1Database,
  pass: { id: string; orgId: string; mode: Mode },
  keepDigest: string,
) =>
  run(
    db,
    'DELETE FROM pass_guest_codes WHERE pass_id = ? AND org_id = ? AND mode = ? AND code_digest <> ?',
    [pass.id, pass.orgId, pass.mode, keepDigest],
  );

/** Deletes up to `limit` expired rows; the count tells the hook whether to come back. */
export async function deleteExpiredGuestCodes(
  db: D1Database,
  now: number,
  limit: number,
): Promise<number> {
  const result = await run(
    db,
    `DELETE FROM pass_guest_codes WHERE rowid IN
       (SELECT rowid FROM pass_guest_codes WHERE expires_at <= ? LIMIT ?)`,
    [now, limit],
  );
  return result.changes;
}

/** The pass a live code opens, or null: an expired row, or one the pass's seal no longer names, is as good as none. */
export async function passIdOfGuestCode(
  db: D1Database,
  orgId: string,
  mode: Mode,
  digest: string,
  now: number,
): Promise<string | null> {
  const row = await first<{ pass_id: string }>(
    db,
    `SELECT c.pass_id FROM pass_guest_codes c
     WHERE c.org_id = ? AND c.mode = ? AND c.code_digest = ? AND c.expires_at > ?
       AND EXISTS (SELECT 1 FROM pass_guest_code_seals s
                   WHERE s.pass_id = c.pass_id AND s.org_id = c.org_id AND s.code_digest = c.code_digest)`,
    [orgId, mode, digest, now],
  );
  return row?.pass_id ?? null;
}
