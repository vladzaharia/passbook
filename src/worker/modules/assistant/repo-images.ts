import { all, first, run } from '../../platform/db.ts';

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
