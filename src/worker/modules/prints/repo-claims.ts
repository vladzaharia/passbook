import { first, run } from '../../platform/db.ts';

export interface ClaimablePrint {
  id: string;
  passId: string;
  orgId: string;
}

/** The active, unclaimed print a code's global reference names. Anything else is null: the caller cannot tell why. */
export async function claimablePrint(db: D1Database, ref: string): Promise<ClaimablePrint | null> {
  const row = await first<{ id: string; pass_id: string; org_id: string }>(
    db,
    "SELECT id, pass_id, org_id FROM pass_prints WHERE print_code_global = ? AND status = 'active' AND claimed_at IS NULL",
    [ref],
  );
  return row ? { id: row.id, passId: row.pass_id, orgId: row.org_id } : null;
}

/** Marks the print claimed; true for the one caller that wins. A raw write: the code is the bearer and no principal exists. */
export async function markClaimed(db: D1Database, printId: string, now: number): Promise<boolean> {
  const { changes } = await run(
    db,
    "UPDATE pass_prints SET claimed_at = ? WHERE id = ? AND status = 'active' AND claimed_at IS NULL",
    [now, printId],
  );
  return changes === 1;
}

/** Undoes a claim whose grant could not be written. */
export async function unmarkClaimed(db: D1Database, printId: string, now: number): Promise<void> {
  await run(db, 'UPDATE pass_prints SET claimed_at = NULL WHERE id = ? AND claimed_at = ?', [
    printId,
    now,
  ]);
}

export async function insertGrant(
  db: D1Database,
  grant: { id: string; printId: string; hash: string; now: number; expiresAt: number },
): Promise<void> {
  await run(
    db,
    'INSERT INTO print_claim_grants (id, print_id, grant_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
    [grant.id, grant.printId, grant.hash, grant.now, grant.expiresAt],
  );
}

/** The pass a live grant points to: unused, unexpired, its print still active. The print may have moved with its pass. */
export async function grantPassId(
  db: D1Database,
  hash: string,
  now: number,
): Promise<string | null> {
  const row = await first<{ pass_id: string }>(
    db,
    `SELECT p.pass_id FROM print_claim_grants g JOIN pass_prints p ON p.id = g.print_id
     WHERE g.grant_hash = ? AND g.used_at IS NULL AND g.expires_at > ? AND p.status = 'active'`,
    [hash, now],
  );
  return row?.pass_id ?? null;
}

/** Spends the grant; true for the one caller that wins. */
export async function spendGrant(db: D1Database, hash: string, now: number): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE print_claim_grants SET used_at = ?
     WHERE grant_hash = ? AND used_at IS NULL AND expires_at > ?
       AND print_id IN (SELECT id FROM pass_prints WHERE status = 'active')`,
    [now, hash, now],
  );
  return changes === 1;
}
