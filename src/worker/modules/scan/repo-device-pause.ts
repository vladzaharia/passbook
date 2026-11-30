import { first } from '../../platform/db.ts';

/** When the kiosk was paused from reach, or null while it runs. */
export async function pausedAtOf(db: D1Database, scannerId: string): Promise<number | null> {
  const row = await first<{ paused_at: number | null }>(
    db,
    'SELECT paused_at FROM scanners WHERE id = ?',
    [scannerId],
  );
  return row?.paused_at ?? null;
}
