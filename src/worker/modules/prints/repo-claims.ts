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
export async function claimablePrint(db: D1Database, ref: string): Promise<ClaimablePrint | null> {
  const row = await first<{
    id: string;
    pass_id: string;
    org_id: string;
    claimed_at: number | null;
  }>(
    db,
    `SELECT x.id, x.pass_id, x.org_id, x.claimed_at FROM pass_prints x
       JOIN passes p ON p.id = x.pass_id JOIN orgs o ON o.id = p.org_id
     WHERE x.print_code_global = ? AND x.status = 'active'
       AND p.status = 'active' AND p.removed_at IS NULL AND p.deleted_at IS NULL AND o.status = 'active'`,
    [ref],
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
  /** When given, the print must also belong to this pass. */
  passId?: string,
): Promise<boolean> {
  const row = await first<{ id: string }>(
    db,
    `SELECT g.id FROM print_claim_grants g JOIN pass_prints x ON x.id = g.print_id
     WHERE x.org_id = ? AND g.print_id = ? AND g.delivered_at IS NOT NULL${passId === undefined ? '' : ' AND x.pass_id = ?'}`,
    passId === undefined ? [orgId, printId] : [orgId, printId, passId],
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
): Promise<{ printId: string; passId: string; orgId: string } | null> {
  const row = await first<{ id: string; pass_id: string; org_id: string }>(
    db,
    'SELECT x.id, x.pass_id, x.org_id FROM print_claim_grants g JOIN pass_prints x ON x.id = g.print_id WHERE g.grant_hash = ?',
    [hash],
  );
  return row ? { printId: row.id, passId: row.pass_id, orgId: row.org_id } : null;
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

/** Whether a rotation by this actor already ran for the pass: its audit row is the mark. */
export async function rotationDone(
  db: D1Database,
  orgId: string,
  passId: string,
  actorId: string,
): Promise<boolean> {
  const row = await first<{ id: number }>(
    db,
    `SELECT id FROM audit_log
     WHERE org_id = ? AND action = 'print.claimed_rotate' AND target_id = ? AND actor_id = ? LIMIT 1`,
    [orgId, passId, actorId],
  );
  return row !== null;
}

/** A grant whose rotation never ran (skipped, dead-lettered) is purged after this long anyway. */
const FALLBACK_AGE_MS = 30 * 86_400_000;

/**
 * Deletes delivered grants whose print ended before `before`. A grant stays while its rotation may still be
 * owed: the print ended by something other than the rotation itself and no rotation was recorded after it.
 */
export async function purgeEndedDelivered(db: D1Database, before: number): Promise<number> {
  const { changes } = await run(
    db,
    `DELETE FROM print_claim_grants WHERE delivered_at IS NOT NULL
       AND print_id IN (
         SELECT x.id FROM pass_prints x
         WHERE x.status != 'active' AND x.voided_at < ?
           AND (x.void_cause IN ('transfer', 'pass_voided', 'code_format')
             OR x.voided_at < ? - ${FALLBACK_AGE_MS}
             OR EXISTS (
               SELECT 1 FROM audit_log a WHERE a.org_id = x.org_id AND a.target_type = 'pass'
                 AND a.target_id = x.pass_id AND a.action = 'print.claimed_rotate'
                 AND a.at >= x.voided_at)))`,
    [before, before],
  );
  return changes;
}

/** The template version a print was made under; null for a print made before it was recorded. */
export async function printTemplateVersion(
  db: D1Database,
  orgId: string,
  printId: string,
): Promise<string | null> {
  const row = await first<{ template_version: string | null }>(
    db,
    'SELECT template_version FROM pass_prints WHERE org_id = ? AND id = ?',
    [orgId, printId],
  );
  return row?.template_version ?? null;
}

/** Whether the template has this version. */
export async function templateHasVersion(
  db: D1Database,
  templateId: string,
  version: string,
): Promise<boolean> {
  const row = await first<{ x: number }>(
    db,
    'SELECT 1 AS x FROM template_versions WHERE template_id = ? AND version = ?',
    [templateId, version],
  );
  return row !== null;
}

/** Whether the org has the version under any template: a print's version that left its template with an identity move. */
export async function versionOfAnyTemplate(
  db: D1Database,
  orgId: string,
  version: string,
): Promise<boolean> {
  const row = await first<{ x: number }>(
    db,
    `SELECT 1 AS x FROM template_versions v JOIN templates t ON t.id = v.template_id
     WHERE t.org_id = ? AND v.version = ? LIMIT 1`,
    [orgId, version],
  );
  return row !== null;
}
