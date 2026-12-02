import { batch, first, stmt } from '../../platform/db.ts';
import { OPEN_STATES } from './repo-runs.ts';

/**
 * Open Apple provision runs of the org that will need a slot but hold no identity row yet. A run whose handle
 * already names an identity row is counted through that row. `needHandle` keeps only runs that have reserved.
 */
const OPEN_RUNS_SQL = (needHandle: boolean) => `
  SELECT COUNT(*) FROM identity_runs r
  WHERE r.org_id = ? AND r.provider = 'apple' AND r.kind = 'provision' AND r.state IN ${OPEN_STATES}
    AND r.id != ? AND r.brand_id IS NOT ?
    AND json_extract(r.external_ref, '$.identityId') IS NULL
    ${needHandle ? "AND json_extract(r.external_ref, '$.handle') IS NOT NULL" : ''}
    AND NOT EXISTS (SELECT 1 FROM signing_identities s WHERE s.handle = json_extract(r.external_ref, '$.handle'))`;

const ROWS_SQL = `
  SELECT COUNT(*) FROM signing_identities
  WHERE org_id = ? AND provenance = 'managed' AND retired_at IS NULL AND brand_id IS NOT ?`;

/** Apple slots the org holds besides this brand: live managed rows (issued or not) plus open runs with no row yet. */
export async function appleSlotsUsed(
  db: D1Database,
  orgId: string,
  brandId: string | null,
  exceptRunId = '',
): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    `SELECT (${ROWS_SQL}) + (${OPEN_RUNS_SQL(false)}) AS n`,
    [orgId, brandId, orgId, exceptRunId, brandId],
  );
  return row?.n ?? 0;
}

/**
 * Reserves the handle for (org, brand) only while the slot count, taken in the same statement, is under `limit`;
 * the batch also records the handle on the run, so a racing run counts this one at once. Nothing is inserted at the limit.
 */
export async function reserveHandle(
  db: D1Database,
  r: {
    handle: string;
    orgId: string;
    brandId: string | null;
    runId: string;
    limit: number;
    now: number;
  },
): Promise<void> {
  await batch(db, [
    stmt(
      db,
      `INSERT OR IGNORE INTO identity_handles (handle, org_id, brand_id, reserved_at)
       SELECT ?, ?, ?, ?
       WHERE (${ROWS_SQL}) + (${OPEN_RUNS_SQL(true)}) < ?`,
      [
        r.handle,
        r.orgId,
        r.brandId,
        r.now,
        r.orgId,
        r.brandId,
        r.orgId,
        r.runId,
        r.brandId,
        r.limit,
      ],
    ),
    stmt(
      db,
      `UPDATE identity_runs
       SET external_ref = json_patch(COALESCE(external_ref, '{}'), json_object('handle', ?)), updated_at = ?
       WHERE id = ? AND EXISTS (
         SELECT 1 FROM identity_handles WHERE handle = ? AND org_id = ? AND brand_id IS ?)`,
      [r.handle, r.now, r.runId, r.handle, r.orgId, r.brandId],
    ),
  ]);
}

/** The handle this (org, brand) already holds: the live managed row's, else a reservation no identity used. */
export async function heldHandle(
  db: D1Database,
  orgId: string,
  brandId: string | null,
): Promise<string | null> {
  const row = await first<{ handle: string }>(
    db,
    `SELECT handle FROM (
       SELECT handle, 0 AS pick, created_at AS at FROM signing_identities
       WHERE org_id = ? AND brand_id IS ? AND provenance = 'managed' AND retired_at IS NULL AND handle IS NOT NULL
       UNION ALL
       SELECT h.handle, 1, h.reserved_at FROM identity_handles h
       WHERE h.org_id = ? AND h.brand_id IS ?
         AND NOT EXISTS (SELECT 1 FROM signing_identities s WHERE s.handle = h.handle)
     ) ORDER BY pick, at, handle LIMIT 1`,
    [orgId, brandId, orgId, brandId],
  );
  return row?.handle ?? null;
}

/** The handle of the org brand, for the prefix of a brand's handle; retired ones count. */
export async function orgBrandHandle(db: D1Database, orgId: string): Promise<string | null> {
  const row = await first<{ handle: string }>(
    db,
    `SELECT handle FROM identity_handles WHERE org_id = ? AND brand_id IS NULL
     ORDER BY reserved_at, handle LIMIT 1`,
    [orgId],
  );
  return row?.handle ?? null;
}

/** True once any identity row, retired included, was issued under the handle. */
export async function handleUsed(db: D1Database, handle: string): Promise<boolean> {
  return (
    (await first(db, 'SELECT 1 AS x FROM signing_identities WHERE handle = ? LIMIT 1', [
      handle,
    ])) !== null
  );
}
