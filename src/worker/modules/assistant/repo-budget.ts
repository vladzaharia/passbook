import { all, batch, placeholders, run, stmt } from '../../platform/db.ts';

/** Records a threshold for the month; true only for the call that wrote the row. */
export async function claimThreshold(
  db: D1Database,
  month: string,
  threshold: number,
  now: number,
): Promise<boolean> {
  const { changes } = await run(
    db,
    'INSERT OR IGNORE INTO ai_budget_alerts (platform_month, threshold, fired_at) VALUES (?, ?, ?)',
    [month, threshold, now],
  );
  return changes > 0;
}

export async function firedThresholds(db: D1Database, month: string): Promise<number[]> {
  const rows = await all<{ threshold: number }>(
    db,
    'SELECT threshold FROM ai_budget_alerts WHERE platform_month = ? ORDER BY threshold',
    [month],
  );
  return rows.map((r) => r.threshold);
}

export const idsOfThreadsBefore = async (db: D1Database, cutoff: number, limit: number) =>
  (
    await all<{ id: string }>(
      db,
      'SELECT id FROM ai_threads WHERE last_activity_at < ? AND purged_at IS NULL LIMIT ?',
      [cutoff, limit],
    )
  ).map((r) => r.id);

/** Drops the text of threads: messages, drafts, proposals, interim text and titles. Metadata stays. */
export async function purgeThreadText(
  db: D1Database,
  ids: readonly string[],
  now: number,
): Promise<void> {
  if (ids.length === 0) return;
  const marks = placeholders(ids.length);
  await batch(db, [
    stmt(db, `DELETE FROM ai_run_messages WHERE thread_id IN (${marks})`, ids),
    stmt(
      db,
      `UPDATE ai_runs SET draft = NULL, proposal = NULL, interim_text = NULL, phase_detail = NULL
       WHERE thread_id IN (${marks})`,
      ids,
    ),
    stmt(db, `UPDATE ai_threads SET title = NULL, purged_at = ? WHERE id IN (${marks})`, [
      now,
      ...ids,
    ]),
  ]);
}

export const idsOfThreadsActiveBefore = async (db: D1Database, cutoff: number, limit: number) =>
  (
    await all<{ id: string }>(db, 'SELECT id FROM ai_threads WHERE last_activity_at < ? LIMIT ?', [
      cutoff,
      limit,
    ])
  ).map((r) => r.id);

/** Deletes threads and everything under them (metadata past its 13 months). */
export async function deleteThreads(db: D1Database, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const marks = placeholders(ids.length);
  await batch(db, [
    stmt(
      db,
      `DELETE FROM ai_run_turns WHERE run_id IN (SELECT id FROM ai_runs WHERE thread_id IN (${marks}))`,
      ids,
    ),
    stmt(db, `DELETE FROM ai_run_messages WHERE thread_id IN (${marks})`, ids),
    stmt(db, `DELETE FROM ai_runs WHERE thread_id IN (${marks})`, ids),
    stmt(db, `DELETE FROM ai_threads WHERE id IN (${marks})`, ids),
  ]);
}
