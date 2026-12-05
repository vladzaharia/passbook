import { all } from '../../platform/db.ts';

const CHUNK = 50;

/** Which of a batch's keys the actor already has a recorded read for, in one query per 50 keys. */
export async function recordedKeys(
  db: D1Database,
  actorKey: string,
  keys: readonly string[],
): Promise<Set<string>> {
  const found = new Set<string>();
  for (let at = 0; at < keys.length; at += CHUNK) {
    const chunk = keys.slice(at, at + CHUNK);
    const rows = await all<{ idempotency_key: string }>(
      db,
      `SELECT idempotency_key FROM scan_offline_reads
       WHERE actor_key = ? AND idempotency_key IN (${chunk.map(() => '?').join(', ')})`,
      [actorKey, ...chunk],
    );
    for (const r of rows) found.add(r.idempotency_key);
  }
  return found;
}
