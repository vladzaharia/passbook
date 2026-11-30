import { all, first, placeholders, run } from '../../platform/db.ts';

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

/** Retires one row for good; false when it was already retired. */
export async function retireIdentityRow(db: D1Database, id: string, at: number): Promise<boolean> {
  const { changes } = await run(
    db,
    'UPDATE signing_identities SET retired_at = ?, issuing = 0 WHERE id = ? AND retired_at IS NULL',
    [at, id],
  );
  return changes > 0;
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
