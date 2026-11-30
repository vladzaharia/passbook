import { all, first, placeholders, run } from '../../platform/db.ts';

export interface ImageRow {
  id: string;
  org_id: string;
  owner: string;
  run_id: string | null;
  r2_key: string;
  width: number;
  height: number;
  size: number;
}

export async function insertImage(db: D1Database, row: ImageRow, now: number): Promise<void> {
  await run(
    db,
    `INSERT INTO ai_images (id, org_id, owner, run_id, r2_key, width, height, size, created_at)
     VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
    [row.id, row.org_id, row.owner, row.r2_key, row.width, row.height, row.size, now],
  );
}

/** Images of the owner no run has claimed yet. */
export async function countUnclaimed(
  db: D1Database,
  orgId: string,
  owner: string,
): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM ai_images WHERE org_id = ? AND owner = ? AND run_id IS NULL',
    [orgId, owner],
  );
  return row?.n ?? 0;
}

/** An unclaimed image of the org owned by `owner`; anyone else's is absent. */
export function getFreeImage(
  db: D1Database,
  orgId: string,
  owner: string,
  id: string,
): Promise<ImageRow | null> {
  return first<ImageRow>(
    db,
    'SELECT * FROM ai_images WHERE org_id = ? AND owner = ? AND id = ? AND run_id IS NULL',
    [orgId, owner, id],
  );
}

export async function claimImage(
  db: D1Database,
  orgId: string,
  runId: string,
  id: string,
): Promise<void> {
  await run(db, 'UPDATE ai_images SET run_id = ? WHERE org_id = ? AND id = ? AND run_id IS NULL', [
    runId,
    orgId,
    id,
  ]);
}

export function runImageRows(db: D1Database, orgId: string, runId: string): Promise<ImageRow[]> {
  return all<ImageRow>(
    db,
    'SELECT * FROM ai_images WHERE org_id = ? AND run_id = ? ORDER BY created_at, id',
    [orgId, runId],
  );
}

/**
 * Images past their run: the run ended or is gone, or nobody claimed the image within `unclaimedBefore`.
 * One page, oldest first.
 */
export function expiredImages(
  db: D1Database,
  unclaimedBefore: number,
  limit: number,
): Promise<{ id: string; r2_key: string }[]> {
  return all<{ id: string; r2_key: string }>(
    db,
    `SELECT id, r2_key FROM ai_images
     WHERE (run_id IS NULL AND created_at < ?1)
        OR (run_id IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM ai_runs r WHERE r.id = ai_images.run_id AND r.ended_at IS NULL))
     ORDER BY created_at, id LIMIT ?2`,
    [unclaimedBefore, limit],
  );
}

export async function deleteImageRows(db: D1Database, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await run(db, `DELETE FROM ai_images WHERE id IN (${placeholders(ids.length)})`, ids);
}

/** Which of these object keys have a row. */
export async function knownKeys(db: D1Database, keys: readonly string[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const rows = await all<{ r2_key: string }>(
    db,
    `SELECT r2_key FROM ai_images WHERE r2_key IN (${placeholders(keys.length)})`,
    keys,
  );
  return new Set(rows.map((r) => r.r2_key));
}
