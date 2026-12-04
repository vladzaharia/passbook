import { batch, classifyD1Error, first, run, stmt } from '../../platform/db.ts';

export interface ClaimablePrint {
  id: string;
  passId: string;
  orgId: string;
  /** When the print was claimed; null while it is free. */
  claimedAt: number | null;
}

/**
 * The active print a code's global reference names (claimed or not), on a pass that is live in an active org. Anything
 * else is null in one read: the caller cannot tell why, nor by how long the answer took.
 */
export async function claimablePrint(
  db: D1Database,
  refs: readonly string[],
): Promise<ClaimablePrint | null> {
  if (refs.length === 0) return null;
  const row = await first<{
    id: string;
    pass_id: string;
    org_id: string;
    claimed_at: number | null;
  }>(
    db,
    `SELECT x.id, x.pass_id, x.org_id, x.claimed_at FROM pass_prints x
       JOIN passes p ON p.id = x.pass_id JOIN orgs o ON o.id = p.org_id
     WHERE x.print_code_global IN (${refs.map(() => '?').join(',')}) AND x.status = 'active'
       AND p.status = 'active' AND p.removed_at IS NULL AND p.deleted_at IS NULL AND o.status = 'active'`,
    [...refs],
  );
  return row
    ? { id: row.id, passId: row.pass_id, orgId: row.org_id, claimedAt: row.claimed_at }
    : null;
}

/**
 * Claims the print and writes its grant in one batch: both happen or neither. A print is claimed once and
 * has one grant (unique index), so a caller that lost a race writes nothing and gets false. Raw writes: the
 * code is the bearer and no principal exists.
 */
export async function claimWithGrant(
  db: D1Database,
  grant: { id: string; printId: string; hash: string; now: number; expiresAt: number },
): Promise<boolean> {
  try {
    const [marked] = await batch(db, [
      stmt(
        db,
        "UPDATE pass_prints SET claimed_at = ? WHERE id = ? AND status = 'active' AND claimed_at IS NULL",
        [grant.now, grant.printId],
      ),
      stmt(
        db,
        `INSERT INTO print_claim_grants (id, print_id, grant_hash, created_at, expires_at)
         SELECT ?, ?, ?, ?, ? WHERE EXISTS (
           SELECT 1 FROM pass_prints WHERE id = ? AND status = 'active' AND claimed_at = ?)`,
        [grant.id, grant.printId, grant.hash, grant.now, grant.expiresAt, grant.printId, grant.now],
      ),
    ]);
    return marked?.meta.changes === 1;
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique') return false;
    throw error;
  }
}

/** The active print of the pass whose grant was delivered: its paper copy is on a phone as well. */
export async function claimedActivePrintId(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<string | null> {
  const row = await first<{ id: string }>(
    db,
    `SELECT x.id FROM pass_prints x JOIN print_claim_grants g ON g.print_id = x.id
     WHERE x.org_id = ? AND x.pass_id = ? AND x.status = 'active' AND g.delivered_at IS NOT NULL`,
    [orgId, passId],
  );
  return row?.id ?? null;
}

/** Whether the print's grant was delivered, whatever the print's status now: the check after a write ended it. */
export async function printDelivered(
  db: D1Database,
  orgId: string,
  printId: string,
): Promise<boolean> {
  const row = await first<{ id: string }>(
    db,
    `SELECT g.id FROM print_claim_grants g JOIN pass_prints x ON x.id = g.print_id
     WHERE x.org_id = ? AND g.print_id = ? AND g.delivered_at IS NOT NULL`,
    [orgId, printId],
  );
  return row !== null;
}

/**
 * Marks the grant delivered once its link went out, only while its print is active: false means the print
 * ended first, so the caller serves nothing or rotates. The spend alone only fences a second use.
 */
export async function markDelivered(db: D1Database, hash: string, now: number): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE print_claim_grants SET delivered_at = ?
     WHERE grant_hash = ? AND used_at IS NOT NULL AND delivered_at IS NULL
       AND print_id IN (SELECT id FROM pass_prints WHERE status = 'active')`,
    [now, hash],
  );
  return changes === 1;
}

/** Marks a spent grant delivered although its print ended meanwhile: the copy went out, and a rotation follows. */
export async function markDeliveredLate(db: D1Database, hash: string, now: number): Promise<void> {
  await run(
    db,
    'UPDATE print_claim_grants SET delivered_at = ? WHERE grant_hash = ? AND used_at IS NOT NULL AND delivered_at IS NULL',
    [now, hash],
  );
}

/** The print a spent grant belongs to, for the late rotation. */
export async function grantPrint(
  db: D1Database,
  hash: string,
): Promise<{ printId: string; passId: string } | null> {
  const row = await first<{ id: string; pass_id: string }>(
    db,
    'SELECT x.id, x.pass_id FROM print_claim_grants g JOIN pass_prints x ON x.id = g.print_id WHERE g.grant_hash = ?',
    [hash],
  );
  return row ? { printId: row.id, passId: row.pass_id } : null;
}

/** Deletes grants that expired or were spent before `before` without being delivered; a delivered one marks its print as on a phone. */
export async function purgeGrants(db: D1Database, before: number): Promise<number> {
  const { changes } = await run(
    db,
    'DELETE FROM print_claim_grants WHERE delivered_at IS NULL AND (expires_at < ? OR (used_at IS NOT NULL AND used_at < ?))',
    [before, before],
  );
  return changes;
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

/**
 * Spends the grant and marks it delivered in one write, only while its print is active: true for the one caller
 * that wins. A void or new code either lands first (nothing is served) or sees the delivery afterwards.
 */
export async function spendAndDeliver(db: D1Database, hash: string, now: number): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE print_claim_grants SET used_at = ?, delivered_at = ?
     WHERE grant_hash = ? AND used_at IS NULL AND expires_at > ?
       AND print_id IN (SELECT id FROM pass_prints WHERE status = 'active')`,
    [now, now, hash, now],
  );
  return changes === 1;
}

/** Deletes delivered grants whose print ended before `before`: the rotation they could trigger was queued at delivery. */
export async function purgeEndedDelivered(db: D1Database, before: number): Promise<number> {
  const { changes } = await run(
    db,
    `DELETE FROM print_claim_grants WHERE delivered_at IS NOT NULL AND delivered_at < ?
       AND print_id IN (SELECT id FROM pass_prints WHERE status != 'active')`,
    [before],
  );
  return changes;
}
