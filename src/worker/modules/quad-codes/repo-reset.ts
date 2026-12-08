import type { Mode } from '../../../shared/contracts/common.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { all, first } from '../../platform/db.ts';

export interface QuadReset {
  id: string;
  orgId: string;
  mode: Mode;
  startedAt: number;
  finishedAt: number | null;
  total: number;
  done: number;
  failed: number;
  /** The last pass id a page finished. */
  cursor: string;
  /** When a page last finished (the start, before the first). */
  updatedAt: number;
}

interface ResetRaw {
  id: string;
  org_id: string;
  mode: Mode;
  started_at: number;
  finished_at: number | null;
  total: number;
  done: number;
  failed: number;
  cursor: string;
  updated_at: number;
}

const toReset = (r: ResetRaw): QuadReset => ({
  id: r.id,
  orgId: r.org_id,
  mode: r.mode,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
  total: r.total,
  done: r.done,
  failed: r.failed,
  cursor: r.cursor,
  updatedAt: r.updated_at,
});

const SELECT =
  'SELECT id, org_id, mode, started_at, finished_at, total, done, failed, cursor, updated_at FROM quad_resets';

/** Opens a run. The unique index on open runs refuses a second one for the same org and mode. */
export function insertReset(g: Grant, row: QuadReset): GrantedStatement {
  return g.insertSelect(
    'quad_resets',
    ['id', 'started_at', 'total', 'done', 'updated_at'],
    [row.id, row.startedAt, row.total, 0, row.startedAt],
  );
}

export interface ResetProgress {
  done: number;
  failed: number;
  cursor: string;
  updatedAt: number;
  finishedAt: number | null;
}

/** Sets the progress after a page, and the end time on the last one. */
export function setResetProgress(
  g: Grant,
  id: string,
  at: string,
  p: ResetProgress,
): GrantedStatement {
  return g.update('quad_resets', {
    set: {
      done: p.done,
      failed: p.failed,
      cursor: p.cursor,
      updated_at: p.updatedAt,
      ...(p.finishedAt === null ? {} : { finished_at: p.finishedAt }),
    },
    where: { id, cursor: at, finished_at: null },
  });
}

/** Takes the page after `at`: only one chain's claim changes a row. */
export function claimReset(g: Grant, r: QuadReset, at: string, now: number): GrantedStatement {
  return g.update('quad_resets', {
    set: { updated_at: Math.max(now, r.updatedAt + 1) },
    where: { id: r.id, cursor: at, updated_at: r.updatedAt, finished_at: null },
  });
}

/** Marks an open run as just touched, only while no page has moved it since `seen`. */
export function touchReset(g: Grant, id: string, seen: number, now: number): GrantedStatement {
  return g.update('quad_resets', {
    set: { updated_at: now },
    where: { id, updated_at: seen, finished_at: null },
  });
}

/** Open runs no page has touched since `before`. */
export async function staleOpenResets(
  db: D1Database,
  before: number,
  limit: number,
): Promise<QuadReset[]> {
  const rows = await all<ResetRaw>(
    db,
    `${SELECT} WHERE finished_at IS NULL AND updated_at < ? ORDER BY updated_at LIMIT ?`,
    [before, limit],
  );
  return rows.map(toReset);
}

export async function resetById(db: D1Database, id: string): Promise<QuadReset | null> {
  const row = await first<ResetRaw>(db, `${SELECT} WHERE id = ?`, [id]);
  return row ? toReset(row) : null;
}

/** The newest run of an org and mode, open or done. */
export async function latestReset(
  db: D1Database,
  orgId: string,
  mode: Mode,
): Promise<QuadReset | null> {
  const row = await first<ResetRaw>(
    db,
    `${SELECT} WHERE org_id = ? AND mode = ? ORDER BY started_at DESC, id DESC LIMIT 1`,
    [orgId, mode],
  );
  return row ? toReset(row) : null;
}

/** The id of the newest run of an org and mode ('0' before the first): the part of each device's offline key that a reset changes. */
export async function resetEpoch(db: D1Database, orgId: string, mode: Mode): Promise<string> {
  return (await latestReset(db, orgId, mode))?.id ?? '0';
}

// Passes made before the run with a live static row. Rolling passes and passes that ever held a guest code are left out, as at the door and in the roster.
const ELIGIBLE = `FROM passes p
  JOIN pass_quad_codes q ON q.pass_id = p.id AND q.org_id = p.org_id AND q.source = 'pass' AND q.retired_at IS NULL
  WHERE p.org_id = ? AND p.mode = ? AND p.created_at <= ? AND p.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM pass_rolling r WHERE r.pass_id = q.pass_id)
    AND NOT EXISTS (SELECT 1 FROM pass_quad_codes g WHERE g.pass_id = q.pass_id AND g.source = 'guest')`;

export async function countResetPasses(
  db: D1Database,
  orgId: string,
  mode: Mode,
  startedAt: number,
  upTo?: string,
): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n ${ELIGIBLE}${upTo === undefined ? '' : ' AND p.id <= ?'}`,
    [orgId, mode, startedAt, ...(upTo === undefined ? [] : [upTo])],
  );
  return row?.n ?? 0;
}

export interface ResetPassRow {
  id: string;
  /** The pass's scan-code column: the digest. */
  digest: string | null;
  status: string;
  /** When the live row was made: at or before the run's start, the pass still waits for its new code. */
  rowAt: number;
}

export async function resetPage(
  db: D1Database,
  orgId: string,
  mode: Mode,
  startedAt: number,
  after: string,
  limit: number,
): Promise<ResetPassRow[]> {
  const rows = await all<{ id: string; scan_code: string | null; status: string; row_at: number }>(
    db,
    `SELECT p.id, p.scan_code, p.status, q.created_at AS row_at ${ELIGIBLE} AND p.id > ? ORDER BY p.id LIMIT ?`,
    [orgId, mode, startedAt, after, limit],
  );
  return rows.map((r) => ({
    id: r.id,
    digest: r.scan_code,
    status: r.status,
    rowAt: r.row_at,
  }));
}
