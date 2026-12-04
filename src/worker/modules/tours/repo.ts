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

export async function upsertTour(
  db: D1Database,
  userId: string,
  progress: TourProgress,
): Promise<void> {
  await run(
    db,
    `INSERT INTO user_tours (user_id, tour_id, status, step, version, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, tour_id) DO UPDATE SET
       status = excluded.status, step = excluded.step, version = excluded.version, updated_at = excluded.updated_at`,
    [userId, progress.tourId, progress.status, progress.step, progress.version, progress.updatedAt],
  );
}
