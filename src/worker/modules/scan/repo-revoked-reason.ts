/** Why a revoked scanner was removed, read only on the revoked path; null for an admin removal. */
export async function readRevokedReason(db: D1Database, id: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT revoked_reason FROM scanners WHERE id=?')
    .bind(id)
    .first<{ revoked_reason: string | null }>();
  return row?.revoked_reason ?? null;
}
