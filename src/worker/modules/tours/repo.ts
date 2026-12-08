import type { LessonProgress, TourStatus } from '../../../shared/contracts/tours.ts';
import { all, first, run } from '../../platform/db.ts';

interface TourRow {
  tour_id: string;
  status: TourStatus;
  step: number;
  version: number;
  updated_at: number;
  kind: 'tour' | 'lesson';
  chapter: number;
  context: string | null;
  started_at: number | null;
}

const toProgress = (r: TourRow): LessonProgress => ({
  tourId: r.tour_id,
  status: r.status,
  step: r.step,
  version: r.version,
  updatedAt: r.updated_at,
  kind: r.kind,
  chapter: r.chapter,
  context: r.context ? (JSON.parse(r.context) as LessonProgress['context']) : null,
  startedAt: r.status === 'started' ? r.started_at : null,
});

export async function toursOfUser(db: D1Database, userId: string): Promise<LessonProgress[]> {
  const rows = await all<TourRow>(
    db,
    'SELECT tour_id, status, step, version, updated_at, kind, chapter, context, started_at FROM user_tours WHERE user_id = ? ORDER BY tour_id',
    [userId],
  );
  return rows.map(toProgress);
}

export async function tourOfUser(
  db: D1Database,
  userId: string,
  tourId: string,
): Promise<LessonProgress | null> {
  const rows = await all<TourRow>(
    db,
    'SELECT tour_id, status, step, version, updated_at, kind, chapter, context, started_at FROM user_tours WHERE user_id = ? AND tour_id = ?',
    [userId, tourId],
  );
  return rows[0] ? toProgress(rows[0]) : null;
}

/**
 * Writes progress unless the stored row has a newer version. An `offered` write only creates a row: it never
 * replaces another status. Returns true when this write created the row or
 * changed its status, so only one of two concurrent writes counts the change.
 */
export async function upsertTour(
  db: D1Database,
  userId: string,
  progress: LessonProgress,
  restarted = false,
): Promise<boolean> {
  const { tourId, status, step, version, updatedAt, kind, chapter, context } = progress;
  const ctx = context ? JSON.stringify(context) : null;
  const startedAt = status === 'started' ? updatedAt : null;
  const created = await run(
    db,
    `INSERT OR IGNORE INTO user_tours (user_id, tour_id, status, step, version, updated_at, kind, chapter, context, started_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [userId, tourId, status, step, version, updatedAt, kind, chapter, ctx, startedAt],
  );
  if (created.changes > 0) return true;
  if (status === 'offered') return false;
  // `started_at` moves only when the lesson (re)starts: a step or chapter within a start keeps it, an explicit
  // restart resets it even over a running row. The stamp is per user (the row is), not per org.
  const restart = status === 'started';
  const stamp = restarted
    ? 'started_at = ?,'
    : "started_at = CASE WHEN status <> 'started' THEN ? ELSE started_at END,";
  const set = `SET ${restart ? stamp : ''}
    status = ?, step = ?, version = ?, updated_at = ?, chapter = ?, context = ?
    WHERE user_id = ? AND tour_id = ? AND version <= ?`;
  const args = [
    ...(restart ? [updatedAt] : []),
    status,
    step,
    version,
    updatedAt,
    chapter,
    ctx,
    userId,
    tourId,
    version,
  ];
  const moved = await run(db, `UPDATE user_tours ${set} AND status <> ?`, [...args, status]);
  if (moved.changes > 0) return true;
  await run(db, `UPDATE user_tours ${set}`, args);
  return false;
}

/** The table each launch-context key points into; every one has `org_id`. */
const CONTEXT_TABLES = {
  deviceId: 'scanners',
  scannerId: 'scanners',
  sessionId: 'scanning_sessions',
  templateId: 'templates',
  passId: 'passes',
  eventId: 'scan_events',
  bundleId: 'bundles',
} as const;

export const CONTEXT_KEYS: readonly string[] = Object.keys(CONTEXT_TABLES);

/** Lessons run in Test: a device or session id in a context must be a Test one. */
const TEST_ONLY_KEYS: readonly string[] = ['deviceId', 'scannerId', 'sessionId'];

/** True when the id in a launch context belongs to this org (and is a Test item where it has a mode). */
export async function contextIdInOrg(
  db: D1Database,
  orgId: string,
  key: keyof typeof CONTEXT_TABLES,
  id: string,
): Promise<boolean> {
  const row = await first<{ one: number }>(
    db,
    `SELECT 1 AS one FROM ${CONTEXT_TABLES[key]} WHERE id = ? AND org_id = ?${
      TEST_ONLY_KEYS.includes(key) ? " AND mode = 'test'" : ''
    }`,
    [id, orgId],
  );
  return row !== null;
}
