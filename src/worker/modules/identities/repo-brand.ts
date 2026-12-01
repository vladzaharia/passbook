import { all, batch, first, placeholders, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import type { AuditEntry } from '../audit/types.ts';

/** The brand's own live Apple ID for new passes, oldest first. */
export async function brandPassIdentityId(
  db: D1Database,
  orgId: string,
  brandId: string,
): Promise<string | null> {
  const row = await first<{ id: string }>(
    db,
    `SELECT id FROM signing_identities
     WHERE org_id = ? AND brand_id = ? AND retired_at IS NULL AND purpose = 'passes' AND cert_pem IS NOT NULL
     ORDER BY created_at, id LIMIT 1`,
    [orgId, brandId],
  );
  return row?.id ?? null;
}

/** Retires one row for good, with its audit entry in the same batch; false when it was already retired. */
export async function retireIdentityRow(
  db: D1Database,
  ctx: ServiceContext,
  id: string,
  at: number,
  audit: AuditEntry,
): Promise<boolean> {
  // The audit row goes first, while the row is still live: a batch runs as one transaction, so only the call that finds it live writes the row.
  const [, update] = await batch(db, [
    auditStmtWhere(
      db,
      ctx,
      audit,
      'EXISTS (SELECT 1 FROM signing_identities WHERE id = ? AND retired_at IS NULL)',
      [id],
    ),
    stmt(
      db,
      'UPDATE signing_identities SET retired_at = ?, issuing = 0 WHERE id = ? AND retired_at IS NULL',
      [at, id],
    ),
  ]);
  return (update?.meta.changes ?? 0) > 0;
}

/** Names of the brands, by id; a brand that is not found has no entry. */
export async function brandNames(
  db: D1Database,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await all<{ id: string; name: string }>(
    db,
    `SELECT id, name FROM brands WHERE id IN (${placeholders(ids.length)})`,
    ids,
  );
  return new Map(rows.map((r) => [r.id, r.name]));
}
