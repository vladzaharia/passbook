export type SuppressionScope = 'org' | 'platform';
export type SuppressionReason = 'unsubscribe' | 'bounce' | 'complaint' | 'manual';

/** The widest scope that suppresses this recipient key for this org (platform first), or null. */
export async function findSuppression(
  db: D1Database,
  orgId: string | null,
  recipientKey: string,
): Promise<SuppressionScope | null> {
  const row = await db
    .prepare(
      `SELECT scope FROM email_suppressions
       WHERE recipient_key = ?1 AND (scope = 'platform' OR (scope = 'org' AND org_id = ?2))
       ORDER BY scope DESC LIMIT 1`,
    )
    .bind(recipientKey, orgId)
    .first<{ scope: SuppressionScope }>();
  return row?.scope ?? null;
}

/** Idempotent: a second insert of the same key and scope changes nothing. */
export async function insertSuppression(
  db: D1Database,
  row: {
    id: string;
    scope: SuppressionScope;
    orgId: string | null;
    recipientKey: string;
    reason: SuppressionReason;
    now: number;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO email_suppressions (id, scope, org_id, recipient_key, reason, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
    )
    .bind(row.id, row.scope, row.orgId, row.recipientKey, row.reason, row.now)
    .run();
}
