import type { ScreenArt, ScreenArtKind } from '../../../shared/contracts/screen-art.ts';
import { all, first, run } from '../../platform/db.ts';

type Db = D1Database;

interface Raw {
  id: string;
  kind: ScreenArtKind;
  sha: string;
  content_type: 'image/png' | 'image/webp';
  width: number;
  height: number;
  bytes: number;
  name: string;
  focus_x: number;
  focus_y: number;
  status: 'active' | 'quarantined';
  created_by_type: 'user' | 'api_key';
  created_by: string;
  created_by_key_name: string | null;
  created_at: number;
}

export interface ArtRow {
  art: ScreenArt;
  r2Key: string;
}

const COLUMNS = `a.id, a.kind, a.sha, a.content_type, a.width, a.height, a.bytes, a.name, a.focus_x,
  a.focus_y, a.status, a.created_by_type, a.created_by, a.created_by_key_name, a.created_at`;

export const toArt = (r: Raw): ScreenArt => ({
  id: r.id,
  kind: r.kind,
  sha: r.sha,
  contentType: r.content_type,
  width: r.width,
  height: r.height,
  bytes: r.bytes,
  name: r.name,
  focus: { x: r.focus_x, y: r.focus_y },
  status: r.status,
  createdBy: {
    type: r.created_by_type,
    id: r.created_by,
    ...(r.created_by_key_name ? { keyName: r.created_by_key_name } : {}),
  },
  createdAt: r.created_at,
});

/** Active rows of a kind: the count the quota reads. */
export async function countActive(db: Db, orgId: string, kind: ScreenArtKind): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    "SELECT count(*) AS n FROM org_screen_art WHERE org_id = ? AND kind = ? AND status = 'active'",
    [orgId, kind],
  );
  return row?.n ?? 0;
}

/** The org's row of this kind whose output or input sha is any of `shas`, whatever its status. */
export async function findBySha(
  db: Db,
  orgId: string,
  kind: ScreenArtKind,
  shas: readonly string[],
): Promise<ScreenArt | null> {
  const list = JSON.stringify(shas);
  const row = await first<Raw>(
    db,
    `SELECT ${COLUMNS} FROM org_screen_art a WHERE a.org_id = ? AND a.kind = ?
      AND (a.sha IN (SELECT value FROM json_each(?)) OR a.input_sha IN (SELECT value FROM json_each(?)))
      ORDER BY a.created_at, a.id LIMIT 1`,
    [orgId, kind, list, list],
  );
  return row ? toArt(row) : null;
}

/** Any of `shas` is quarantined in this org, as a row or as kept evidence not yet released. */
export async function isBlocked(db: Db, orgId: string, shas: readonly string[]): Promise<boolean> {
  const list = JSON.stringify(shas);
  const row = await first<{ x: number }>(
    db,
    `SELECT 1 AS x WHERE EXISTS (SELECT 1 FROM org_screen_art a WHERE a.org_id = ? AND a.status = 'quarantined'
        AND (a.sha IN (SELECT value FROM json_each(?)) OR a.input_sha IN (SELECT value FROM json_each(?))))
      OR EXISTS (SELECT 1 FROM screen_art_evidence e WHERE e.org_id = ? AND e.released_at IS NULL
        AND e.sha IN (SELECT value FROM json_each(?)))`,
    [orgId, list, list, orgId, list],
  );
  return row !== null;
}

/** Active rows among `shas`. */
export async function activeBySha(
  db: Db,
  orgId: string,
  shas: readonly string[],
): Promise<{ sha: string; kind: ScreenArtKind }[]> {
  if (shas.length === 0) return [];
  return all<{ sha: string; kind: ScreenArtKind }>(
    db,
    `SELECT a.sha, a.kind FROM org_screen_art a WHERE a.org_id = ? AND a.status = 'active'
      AND a.sha IN (SELECT value FROM json_each(?))`,
    [orgId, JSON.stringify(shas)],
  );
}

/** One row of the org, whatever its status, with its object key. */
export async function artById(db: Db, orgId: string, id: string): Promise<ArtRow | null> {
  const row = await first<Raw & { r2_key: string }>(
    db,
    `SELECT ${COLUMNS}, a.r2_key FROM org_screen_art a WHERE a.org_id = ? AND a.id = ?`,
    [orgId, id],
  );
  return row ? { art: toArt(row), r2Key: row.r2_key } : null;
}

export interface ListPage {
  items: ScreenArt[];
  nextCursor: string | null;
}

/** Newest first. A cursor is `createdAt:id` of the last row seen. */
export async function listArt(
  db: Db,
  orgId: string,
  query: { kind?: ScreenArtKind; after?: { createdAt: number; id: string }; limit: number },
): Promise<ListPage> {
  const where = ['a.org_id = ?'];
  const params: (string | number)[] = [orgId];
  if (query.kind) {
    where.push('a.kind = ?');
    params.push(query.kind);
  }
  if (query.after) {
    where.push('(a.created_at < ? OR (a.created_at = ? AND a.id < ?))');
    params.push(query.after.createdAt, query.after.createdAt, query.after.id);
  }
  const rows = await all<Raw>(
    db,
    `SELECT ${COLUMNS} FROM org_screen_art a WHERE ${where.join(' AND ')}
      ORDER BY a.created_at DESC, a.id DESC LIMIT ?`,
    [...params, query.limit + 1],
  );
  const page = rows.slice(0, query.limit).map(toArt);
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor: rows.length > query.limit && last ? `${last.createdAt}:${last.id}` : null,
  };
}

/** Marks the org's bucket prefix as possibly holding an unnamed object; always before a put or delete. */
export async function markReconcile(db: Db, orgId: string, now: number): Promise<void> {
  await run(
    db,
    `INSERT INTO screen_art_reconcile (org_id, marked_at) VALUES (?, ?)
      ON CONFLICT (org_id) DO UPDATE SET marked_at = excluded.marked_at`,
    [orgId, now],
  );
}

/** The org of a row, before any tenant authority exists for it. */
export const artTarget = (db: Db, id: string) =>
  first<{ orgId: string }>(db, 'SELECT org_id AS orgId FROM org_screen_art WHERE id = ?', [id]);
