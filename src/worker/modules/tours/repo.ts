import type { TourProgress, TourStatus } from '../../../shared/contracts/tours.ts';
import { all, run } from '../../platform/db.ts';

interface TourRow {
  tour_id: string;
  status: TourStatus;
  step: number;
  version: number;
  updated_at: number;
}

const toProgress = (r: TourRow): TourProgress => ({
  tourId: r.tour_id,
  status: r.status,
  step: r.step,
  version: r.version,
  updatedAt: r.updated_at,
});

export async function toursOfUser(db: D1Database, userId: string): Promise<TourProgress[]> {
  const rows = await all<TourRow>(
    db,
    'SELECT tour_id, status, step, version, updated_at FROM user_tours WHERE user_id = ? ORDER BY tour_id',
    [userId],
  );
  return rows.map(toProgress);
}

export async function tourOfUser(
  db: D1Database,
  userId: string,
  tourId: string,
): Promise<TourProgress | null> {
  const rows = await all<TourRow>(
    db,
    'SELECT tour_id, status, step, version, updated_at FROM user_tours WHERE user_id = ? AND tour_id = ?',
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
  progress: TourProgress,
): Promise<boolean> {
  const { tourId, status, step, version, updatedAt } = progress;
  const created = await run(
    db,
    `INSERT OR IGNORE INTO user_tours (user_id, tour_id, status, step, version, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [userId, tourId, status, step, version, updatedAt],
  );
  if (created.changes > 0) return true;
  if (status === 'offered') return false;
  const set =
    'SET status = ?, step = ?, version = ?, updated_at = ? WHERE user_id = ? AND tour_id = ? AND version <= ?';
  const args = [status, step, version, updatedAt, userId, tourId, version] as const;
  const moved = await run(db, `UPDATE user_tours ${set} AND status <> ?`, [...args, status]);
  if (moved.changes > 0) return true;
  await run(db, `UPDATE user_tours ${set}`, args);
  return false;
}
