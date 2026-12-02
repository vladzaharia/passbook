import { first } from '../../platform/db.ts';

/** Misses, one counter row per instant, so a window slides instead of resetting on a boundary. */
export async function countSince(db: D1Database, key: string, since: number): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    'SELECT COALESCE(SUM(count), 0) AS n FROM counters WHERE key = ? AND window_start > ?',
    [key, since],
  );
  return row?.n ?? 0;
}

/** The latest start among a key's rows, or null: when a lock began. */
export async function latestStart(
  db: D1Database,
  key: string,
  since: number,
): Promise<number | null> {
  const row = await first<{ at: number | null }>(
    db,
    'SELECT MAX(window_start) AS at FROM counters WHERE key = ? AND window_start > ?',
    [key, since],
  );
  return row?.at ?? null;
}
